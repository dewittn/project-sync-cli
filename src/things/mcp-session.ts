import { version } from "../../package.json";
import { errorCode } from "../failure.ts";
import { checkCall } from "./allowed-calls.ts";
import { NotSentError, RefusedError, ThingsError } from "./errors.ts";
import {
  type FakeServer,
  SERVER_NAME,
  type ServerProcess,
  startServer,
} from "./server.ts";
import { isObject, isText, type JsonObject, parseObject } from "./values.ts";

const PROTOCOL_VERSION = "2025-06-18";
const DEFAULT_TIMEOUT_MS = 20_000;
const CLOSING_TIME_MS = 1_000;
const MAX_ERROR_TEXT = 500;
const REFUSAL_CODES = [-32600, -32601, -32602];

const NOT_ALLOWED =
  "macOS did not allow it. Check the privacy and security settings.";
const DAMAGED =
  "The program is damaged or incomplete. Let a Things update finish, or install Things again.";
const START_ADVICE: Record<string, string> = {
  EPERM: NOT_ALLOWED,
  EACCES: NOT_ALLOWED,
  ENOEXEC: DAMAGED,
  EBADMACHO: DAMAGED,
  EBADEXEC: DAMAGED,
};

type Pending = {
  label: string;
  resolve: (result: JsonObject) => void;
  reject: (error: Error) => void;
};

export type SessionOptions = {
  fake?: FakeServer;
  timeoutMs?: number;
  progress?: (message: string) => void;
};

export type ToolCaller = Pick<McpSession, "callTool">;

export class McpSession {
  readonly #server: ServerProcess;
  readonly #isChecked: boolean;
  readonly #timeoutMs: number;
  readonly #progress: (message: string) => void;
  readonly #pending = new Map<number, Pending>();
  readonly #exited = Promise.withResolvers<void>();
  #nextId = 1;
  #unread = "";
  #errorText = "";
  #endReason: ThingsError | undefined;

  private constructor({
    fake,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    progress = () => {},
  }: SessionOptions) {
    this.#isChecked = !fake?.skipsCheck;
    this.#timeoutMs = timeoutMs;
    this.#progress = progress;
    this.#server = startOrExplain(fake);
    this.#listen();
  }

  static async open(options: SessionOptions = {}): Promise<McpSession> {
    const session = new McpSession(options);
    try {
      await session.#shakeHands();
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  async callTool(name: string, args: JsonObject): Promise<JsonObject> {
    const params = asSent({ name, arguments: args });
    if (this.#isChecked) checkCall(params.name, params.arguments);
    const result = await this.#request("tools/call", params, name);
    this.#progress(`${SERVER_NAME}: ${name} was answered`);
    const text = textOf(result);
    if (result.isError)
      throw new RefusedError(
        `${SERVER_NAME} refused ${name}: ${text ?? "no reason given"}`,
      );
    if (isObject(result.structuredContent)) return result.structuredContent;
    const answer = text === undefined ? undefined : parseObject(text);
    if (answer) return answer;
    throw new ThingsError(
      `${SERVER_NAME} answered ${name} without the field "structuredContent".`,
    );
  }

  listTools(): Promise<JsonObject> {
    return this.#request("tools/list", {});
  }

  async close(): Promise<void> {
    this.#server.stdin.end();
    const timer = setTimeout(
      () => this.#server.kill("SIGKILL"),
      CLOSING_TIME_MS,
    );
    await this.#exited.promise;
    clearTimeout(timer);
  }

  #listen(): void {
    const { stdin, stdout, stderr } = this.#server;
    stdin.on("error", () => {});
    stdout.setEncoding("utf8").on("data", (text: string) => this.#read(text));
    stderr.setEncoding("utf8").on("data", (text: string) => {
      this.#errorText = (this.#errorText + text).slice(-MAX_ERROR_TEXT);
    });
    this.#server.on("error", (error) => {
      this.#end(describeStartFailure(error));
      this.#exited.resolve();
    });
    this.#server.on("exit", () => this.#exited.resolve());
    this.#server.on("close", (code, signal) =>
      this.#end(
        new ThingsError(
          `${SERVER_NAME} stopped (${code ?? signal}). ${this.#errorText.trim()}`.trim(),
        ),
      ),
    );
  }

  async #shakeHands(): Promise<void> {
    const reply = await this.#request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "prjsync", version },
    });
    if (reply.protocolVersion !== PROTOCOL_VERSION)
      throw new ThingsError(
        `${SERVER_NAME} answered with protocolVersion ${String(reply.protocolVersion)}, not ${PROTOCOL_VERSION}.`,
      );
    this.#send({ method: "notifications/initialized" });
  }

  async #request(
    method: string,
    params: JsonObject,
    label = method,
  ): Promise<JsonObject> {
    if (this.#endReason) throw new NotSentError(this.#endReason.message);
    const id = this.#nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<JsonObject>();
    const timer = setTimeout(
      () =>
        reject(
          new ThingsError(
            `${SERVER_NAME} did not answer ${label} within ${this.#timeoutMs} ms.`,
          ),
        ),
      this.#timeoutMs,
    );
    this.#pending.set(id, { label, resolve, reject });
    this.#send({ id, method, params });
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      this.#pending.delete(id);
    }
  }

  #send(message: JsonObject): void {
    this.#server.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`,
    );
  }

  #read(text: string): void {
    const lines = (this.#unread + text).split("\n");
    this.#unread = lines.pop() ?? "";
    lines
      .filter((line) => line.trim() !== "")
      .forEach((line) => this.#settle(line));
  }

  #settle(line: string): void {
    const message = parseObject(line);
    if (!message)
      return this.#end(
        new ThingsError(`${SERVER_NAME} sent a line that is not a message.`),
      );
    const pending = this.#pending.get(message.id as number);
    if (!pending || "method" in message) return;
    const { label, resolve, reject } = pending;
    if (isObject(message.error)) return reject(toError(message.error, label));
    if (isObject(message.result)) return resolve(message.result);
    reject(
      new ThingsError(
        `${SERVER_NAME} answered ${label} without the field "result".`,
      ),
    );
  }

  #end(reason: ThingsError): void {
    this.#endReason ??= reason;
    this.#pending.forEach(({ reject }) => reject(this.#endReason!));
  }
}

function startOrExplain(fake?: FakeServer): ServerProcess {
  try {
    return startServer(fake);
  } catch (error) {
    const isStartFailure = (error as NodeJS.ErrnoException).syscall === "spawn";
    throw isStartFailure ? describeStartFailure(error as Error) : error;
  }
}

function describeStartFailure(error: NodeJS.ErrnoException): ThingsError {
  const program = error.path ?? "its program";
  const code = errorCode(error);
  if (code === "ENOENT")
    return new NotSentError(
      `${SERVER_NAME} is missing: there is no ${program}. prjsync needs Things 3.26 or later in the Applications folder.`,
    );
  return new NotSentError(
    `${SERVER_NAME} cannot be started: ${program} (${code}). ${START_ADVICE[code] ?? "Check that Things 3.26 or later opens on this Mac."}`,
  );
}

function asSent(params: JsonObject): JsonObject {
  return JSON.parse(JSON.stringify(params)) as JsonObject;
}

function textOf({ content }: JsonObject): string | undefined {
  const first: unknown = Array.isArray(content) ? content[0] : undefined;
  return isObject(first) && isText(first.text) ? first.text : undefined;
}

function toError({ code, message }: JsonObject, label: string): ThingsError {
  const text = `${SERVER_NAME} refused ${label}: ${isText(message) ? message : "no reason given"}`;
  if (REFUSAL_CODES.includes(code as number)) return new RefusedError(text);
  return new ThingsError(text);
}

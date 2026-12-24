const PROTOCOL_VERSION = "2025-06-18";
const DEFAULT_TIMEOUT_MS = 20_000;

type JsonObject = Record<string, unknown>;

type Pending = {
  resolve: (result: JsonObject) => void;
  reject: (error: Error) => void;
};

type ToolContent = { type: string; text?: string };

export type McpSessionOptions = {
  command: string[];
  allowedTools: readonly string[];
  timeoutMs?: number;
};

export class ToolNotAllowedError extends Error {}
export class ToolRefusedError extends Error {}

function spawnServer(command: string[]) {
  return Bun.spawn(command, { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
}

export class McpSession {
  #process: ReturnType<typeof spawnServer>;
  #allowedTools: ReadonlySet<string>;
  #timeoutMs: number;
  #pending = new Map<number, Pending>();
  #nextId = 1;
  #endReason: Error | undefined;

  private constructor({
    command,
    allowedTools,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }: McpSessionOptions) {
    this.#allowedTools = new Set(allowedTools);
    this.#timeoutMs = timeoutMs;
    this.#process = spawnServer(command);
    void this.#readReplies();
  }

  static async open(options: McpSessionOptions): Promise<McpSession> {
    const session = new McpSession(options);
    try {
      await session.#handshake();
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  async callTool(name: string, args: JsonObject): Promise<JsonObject> {
    if (!this.#allowedTools.has(name)) {
      throw new ToolNotAllowedError(
        `The tool ${name} is not allowed in this session. Nothing was sent.`,
      );
    }
    const result = await this.#request("tools/call", { name, arguments: args });
    const content = (result.content ?? []) as ToolContent[];
    const text = content[0]?.text;
    if (result.isError)
      throw new ToolRefusedError(
        `${name} was refused: ${text ?? "no reason given"}`,
      );
    if (result.structuredContent) return result.structuredContent as JsonObject;
    if (text === undefined)
      throw new Error(
        `The answer to ${name} lacks "structuredContent" and "content[0].text".`,
      );
    return parseObject(text, `the answer to ${name}`);
  }

  async listTools(): Promise<string[]> {
    const { tools } = await this.#request("tools/list", {});
    return (tools as { name: string }[]).map((tool) => tool.name);
  }

  async close(): Promise<void> {
    await this.#process.stdin.end();
    this.#process.kill();
    await this.#process.exited;
  }

  async #handshake(): Promise<void> {
    const reply = await this.#request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "prjsync-dev", version: "0.0.0" },
    });
    if (reply.protocolVersion !== PROTOCOL_VERSION) {
      throw new Error(
        `The server answered with protocolVersion ${String(reply.protocolVersion)}, not ${PROTOCOL_VERSION}.`,
      );
    }
    this.#send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  async #request(method: string, params: JsonObject): Promise<JsonObject> {
    if (this.#endReason) throw this.#endReason;
    const id = this.#nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<JsonObject>();
    const timer = setTimeout(
      () =>
        reject(
          new Error(`No answer to ${method} within ${this.#timeoutMs} ms.`),
        ),
      this.#timeoutMs,
    );
    this.#pending.set(id, { resolve, reject });
    this.#send({ jsonrpc: "2.0", id, method, params });
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      this.#pending.delete(id);
    }
  }

  #send(message: JsonObject): void {
    void this.#process.stdin.write(`${JSON.stringify(message)}\n`);
    void this.#process.stdin.flush();
  }

  async #readReplies(): Promise<void> {
    try {
      await this.#readLines();
      const errorText = (
        await new Response(this.#process.stderr).text()
      ).trim();
      this.#end(new Error(`The server stopped. ${errorText}`.trim()));
    } catch (error) {
      this.#end(error as Error);
    }
  }

  async #readLines(): Promise<void> {
    const decoder = new TextDecoder();
    let buffered = "";
    for await (const chunk of this.#process.stdout) {
      buffered += decoder.decode(chunk, { stream: true });
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      lines
        .filter((line) => line.trim() !== "")
        .forEach((line) => this.#settle(line));
    }
  }

  #settle(line: string): void {
    const message = parseObject(line, "a line from the server");
    const pending = this.#pending.get(message.id as number);
    if (!pending) return;
    if (!message.error) return pending.resolve(message.result as JsonObject);
    pending.reject(
      new ToolRefusedError((message.error as { message: string }).message),
    );
  }

  #end(reason: Error): void {
    this.#endReason = reason;
    this.#pending.forEach(({ reject }) => reject(reason));
  }
}

function parseObject(text: string, source: string): JsonObject {
  try {
    return JSON.parse(text) as JsonObject;
  } catch {
    throw new Error(`Could not read ${source} as JSON.`);
  }
}

import { describeError } from "../failure.ts";
import type { HomeFile } from "../home/files.ts";
import type { Home } from "../home/home.ts";
import type { Mode } from "../session.ts";

const LOG_FILE: HomeFile = "prjsync.log";

const NOT_SHOWN = "The output was closed before this could be shown";

type Level = "error" | "warning";

export class Report {
  readonly #command: string;
  readonly #isVerbose: boolean;
  readonly #mode: Mode;
  readonly #home: Home | undefined;

  constructor(command: string, isVerbose: boolean, mode: Mode, home?: Home) {
    this.#command = command;
    this.#isVerbose = isVerbose;
    this.#mode = mode;
    this.#home = home;
  }

  static surviveClosedOutput(): void {
    for (const output of [process.stdout, process.stderr])
      output.on("error", () => {});
  }

  result(text: string): void {
    process.stdout.write(`${text}\n`);
  }

  async outcome(
    text: string,
    isSecret: (text: string) => boolean,
  ): Promise<boolean> {
    const isShown = await new Promise<boolean>((resolve) => {
      process.stdout.write(`${text}\n`, (error) => resolve(!error));
    });
    if (!isShown)
      await this.#log(
        "warning",
        isSecret(text)
          ? `${NOT_SHOWN}. It holds a part of the NocoDB token, so it is not here either.`
          : `${NOT_SHOWN}:\n${text}`,
        {},
      );
    return isShown;
  }

  notice(text: string): void {
    process.stderr.write(`${text}\n`);
  }

  progress(text: string): void {
    if (this.#isVerbose) this.notice(text);
  }

  async warn(text: string, details: object = {}): Promise<void> {
    this.notice(`Warning: ${text}`);
    await this.#log("warning", text, details);
  }

  async logWarning(text: string): Promise<void> {
    await this.#log("warning", text, {});
  }

  async logError(text: string, details: object): Promise<void> {
    await this.#log("error", text, details);
  }

  async fail(error: unknown): Promise<void> {
    const { message, details } = describeError(error);
    this.notice(this.#describe(message));
    if (this.#home) return this.#log("error", message, details);
    if (this.#mode.isAgent) return;
    process.stderr.write("There is no usable home folder to log this in.\n");
  }

  #describe(message: string): string {
    const { isAgent, format } = this.#mode;
    if (format === "json") return JSON.stringify({ error: message });
    return `Error: ${isAgent ? message.replace(/\s+/g, " ") : message}`;
  }

  async #log(level: Level, message: string, details: object): Promise<void> {
    const entry = {
      time: new Date().toISOString(),
      level,
      command: this.#command,
      message,
      ...details,
    };
    try {
      await this.#home?.append(LOG_FILE, `${JSON.stringify(entry)}\n`);
    } catch (error) {
      process.stderr.write(
        `The ${level} could not be logged: ${describeError(error).message}\n`,
      );
    }
  }
}

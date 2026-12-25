import { describeError } from "../failure.ts";
import type { HomeFile } from "../home/files.ts";
import type { Home } from "../home/home.ts";
import type { Mode } from "../session.ts";

const LOG_FILE: HomeFile = "prjsync.log";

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

  result(text: string): void {
    process.stdout.write(`${text}\n`);
  }

  notice(text: string): void {
    process.stderr.write(`${text}\n`);
  }

  progress(text: string): void {
    if (this.#isVerbose) process.stderr.write(`${text}\n`);
  }

  async warn(text: string, details: object = {}): Promise<void> {
    process.stderr.write(`Warning: ${text}\n`);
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

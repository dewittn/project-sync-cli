import { Failure } from "../failure.ts";
import type { HomeFile } from "../home/files.ts";
import type { Home } from "../home/home.ts";

const LOG_FILE: HomeFile = "prjsync.log";

type Level = "error" | "warning";

export class Report {
  readonly #command: string;
  readonly #isVerbose: boolean;
  readonly #home: Home | undefined;

  constructor(command: string, isVerbose: boolean, home?: Home) {
    this.#command = command;
    this.#isVerbose = isVerbose;
    this.#home = home;
  }

  result(text: string): void {
    process.stdout.write(`${text}\n`);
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

  async fail(error: unknown): Promise<void> {
    const { message, details } = describe(error);
    process.stderr.write(`Error: ${message}\n`);
    if (this.#home) return this.#log("error", message, details);
    process.stderr.write("There is no usable home folder to log this in.\n");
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
        `The ${level} could not be logged: ${describe(error).message}\n`,
      );
    }
  }
}

function describe(error: unknown): { message: string; details: object } {
  if (error instanceof Failure)
    return { message: error.message, details: error.details };
  const { name, message, stack } =
    error instanceof Error ? error : new Error("something else was thrown");
  return {
    message: `This is a mistake in prjsync: ${name}: ${message}`,
    details: { stack },
  };
}

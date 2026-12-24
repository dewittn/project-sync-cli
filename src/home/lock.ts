import { constants, type FileHandle, open } from "node:fs/promises";
import { platform } from "node:os";
import { errorCode, Failure } from "../failure.ts";

const LOCKED_BY_MACOS_UNTIL_CLOSED = 0x20;
const FLAGS =
  constants.O_RDWR |
  constants.O_CREAT |
  constants.O_NONBLOCK |
  LOCKED_BY_MACOS_UNTIL_CLOSED;
const OWNER_ONLY = 0o600;
const HELD_BY_ANOTHER = ["EAGAIN", "EWOULDBLOCK"];

export class Lock {
  readonly #handle: FileHandle;

  private constructor(handle: FileHandle) {
    this.#handle = handle;
  }

  static async take(file: string): Promise<Lock | undefined> {
    if (platform() !== "darwin")
      throw new Failure("prjsync can lock its records only on macOS.");
    try {
      return new Lock(await open(file, FLAGS, OWNER_ONLY));
    } catch (error) {
      if (HELD_BY_ANOTHER.includes(errorCode(error))) return undefined;
      throw error;
    }
  }

  async describe(text: string): Promise<void> {
    await this.#handle.truncate(0);
    await this.#handle.write(text, 0);
  }

  async release(): Promise<void> {
    await this.#handle.close();
  }
}

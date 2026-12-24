import { PassThrough } from "node:stream";

const RETURN = 0x0d;
const NEWLINE = 0x0a;

export class LineGate {
  readonly output = new PassThrough();
  readonly #source: NodeJS.ReadStream;
  #held = Buffer.alloc(0);
  #isOpen = false;
  #hasEnded = false;
  #skipsNewline = false;

  constructor(source: NodeJS.ReadStream) {
    this.#source = source;
    if (source.isTTY) source.setRawMode(true);
    source.on("data", this.#receive);
    source.on("end", this.#end);
  }

  passOneLine(): void {
    this.#isOpen = true;
    this.#pass();
  }

  close(): void {
    this.#source.off("data", this.#receive);
    this.#source.off("end", this.#end);
    if (this.#source.isTTY) this.#source.setRawMode(false);
    this.#source.pause();
  }

  #receive = (chunk: Buffer): void => {
    this.#held = Buffer.concat([this.#held, chunk]);
    this.#pass();
  };

  #end = (): void => {
    this.#hasEnded = true;
    this.#pass();
  };

  #pass(): void {
    if (this.#skipsNewline && this.#held.length) {
      this.#skipsNewline = false;
      if (this.#held[0] === NEWLINE) this.#held = this.#held.subarray(1);
    }
    if (!this.#isOpen) return;
    const end = this.#held.findIndex(
      (byte) => byte === RETURN || byte === NEWLINE,
    );
    const length = end === -1 ? this.#held.length : end + 1;
    const passed = this.#held.subarray(0, length);
    this.#held = this.#held.subarray(length);
    this.#isOpen = end === -1;
    this.#skipsNewline = end !== -1 && passed[end] === RETURN;
    if (passed.length) this.output.write(passed);
    if (this.#isOpen && this.#hasEnded) this.output.end();
  }
}

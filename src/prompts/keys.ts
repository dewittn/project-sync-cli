import { emitKeypressEvents } from "node:readline";
import { PassThrough } from "node:stream";

export type Key = {
  name: string;
  text: string;
  isCtrl: boolean;
  isPasted: boolean;
  number?: string;
};

type Pressed = {
  name?: string | null;
  sequence?: string;
  ctrl?: boolean;
  meta?: boolean;
};

const RETURN = /[\r\n]/;
const NUMBER_AND_RETURN = /^(\d+)\r$/;
const DIGITS = /^\d+$/;
const ESCAPE = "\u001b";
const START_OF_KEY = Buffer.from(ESCAPE);
const END_OF_PASTE_MS = 50;
const LONE_ESCAPE_MS = 50;

export class Keys {
  readonly #source: NodeJS.ReadStream;
  readonly #decoder = new PassThrough();
  readonly #onEnd: () => void;
  #isInPaste = false;
  #isPastedChunk = false;
  #number: string | undefined;
  #pastedAt = -Infinity;
  #loneEscape: ReturnType<typeof setTimeout> | undefined;
  readonly #onKey: (key: Key) => void;

  constructor(
    source: NodeJS.ReadStream,
    onKey: (key: Key) => void,
    onEnd: () => void,
  ) {
    this.#source = source;
    this.#onEnd = onEnd;
    this.#onKey = onKey;
    emitKeypressEvents(this.#decoder);
    this.#decoder.on(
      "keypress",
      (text: string | null | undefined, pressed: Pressed) => {
        const { name, ctrl = false, meta = false } = pressed;
        if (name === "paste-start" || name === "paste-end") {
          this.#isInPaste = name === "paste-start";
          return;
        }
        onKey({
          name: name ?? "",
          text: ctrl || meta ? "" : (text ?? ""),
          isCtrl: ctrl,
          isPasted: this.#isInPaste || this.#isPastedChunk,
          ...(name === "return" && !this.#isInPaste && this.#number
            ? { number: this.#number }
            : {}),
        });
      },
    );
    source.setRawMode(true);
    source.on("data", this.#receive);
    source.on("end", onEnd);
    source.on("error", onEnd);
  }

  close(): void {
    clearTimeout(this.#loneEscape);
    this.#source.off("data", this.#receive);
    this.#source.off("end", this.#onEnd);
    this.#source.off("error", this.#onEnd);
    this.#source.setRawMode(false);
    this.#source.pause();
  }

  readonly #receive = (chunk: Buffer): void => {
    const isAfterEscape = this.#loneEscape !== undefined;
    clearTimeout(this.#loneEscape);
    this.#loneEscape = undefined;
    if (!isAfterEscape && chunk.toString() === ESCAPE) {
      this.#loneEscape = setTimeout(this.#pressEscape, LONE_ESCAPE_MS);
      return;
    }
    this.#read(isAfterEscape ? Buffer.concat([START_OF_KEY, chunk]) : chunk);
  };

  readonly #pressEscape = (): void => {
    this.#loneEscape = undefined;
    this.#onKey({
      name: "escape",
      text: "",
      isCtrl: false,
      isPasted: this.#isInPaste,
    });
  };

  #read(chunk: Buffer): void {
    const text = chunk.toString();
    const now = performance.now();
    const isEndOfPaste = now - this.#pastedAt < END_OF_PASTE_MS;
    const hasReturn = text.length > 1 && RETURN.test(text);
    this.#number = isEndOfPaste ? undefined : NUMBER_AND_RETURN.exec(text)?.[1];
    if (hasReturn) this.#pastedAt = now;
    this.#isPastedChunk =
      hasReturn ||
      isEndOfPaste ||
      (text.length > 1 && !DIGITS.test(text) && !text.startsWith(ESCAPE));
    this.#decoder.write(chunk);
  }
}

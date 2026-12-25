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
const END_OF_PASTE_MS = 50;

export class Keys {
  readonly #source: NodeJS.ReadStream;
  readonly #decoder = new PassThrough();
  readonly #onEnd: () => void;
  #isInPaste = false;
  #isPastedChunk = false;
  #number: string | undefined;
  #pastedAt = -Infinity;

  constructor(
    source: NodeJS.ReadStream,
    onKey: (key: Key) => void,
    onEnd: () => void,
  ) {
    this.#source = source;
    this.#onEnd = onEnd;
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
    this.#source.off("data", this.#receive);
    this.#source.off("end", this.#onEnd);
    this.#source.off("error", this.#onEnd);
    this.#source.setRawMode(false);
    this.#source.pause();
  }

  readonly #receive = (chunk: Buffer): void => {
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
  };
}

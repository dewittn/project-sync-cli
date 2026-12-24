import { Failure } from "../failure.ts";

const SENDABLE = /^[\x21-\x7e]+$/;
const PIECE_LENGTH = 4;

export class Token {
  readonly #value: string;

  constructor(value: string) {
    if (!SENDABLE.test(value))
      throw new Failure(
        "The NocoDB token is empty or holds a character that a request cannot carry.",
      );
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  isInAnswer(answer: unknown): boolean {
    const escaped = JSON.stringify(this.#value).slice(1, -1);
    return JSON.stringify(answer).includes(escaped);
  }

  hasPieceIn(text: string, length = PIECE_LENGTH): boolean {
    const lastStart = Math.max(0, this.#value.length - length);
    for (let start = 0; start <= lastStart; start++)
      if (text.includes(this.#value.slice(start, start + length))) return true;
    return false;
  }
}

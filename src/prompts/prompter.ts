import { createInterface, type Interface } from "node:readline";
import { Writable } from "node:stream";
import { Failure } from "../failure.ts";
import { LineGate } from "./line-gate.ts";

export class Prompter {
  readonly #gate = new LineGate(process.stdin);
  readonly #screen = process.stderr;
  readonly #lines: AsyncIterator<string>;
  readonly #reader: Interface;
  #isHidden = false;

  constructor() {
    const echo = new Writable({
      write: (chunk: Uint8Array, _, done) => {
        if (!this.#isHidden) this.#screen.write(chunk);
        done();
      },
    });
    this.#reader = createInterface({
      input: this.#gate.output,
      output: echo,
      terminal: process.stdin.isTTY === true,
      historySize: 0,
    });
    this.#lines = this.#reader[Symbol.asyncIterator]();
  }

  say(text: string): void {
    this.#screen.write(`${text}\n`);
  }

  async ask(question: string): Promise<string> {
    this.#screen.write(`${question} `);
    this.#reader.setPrompt(`${question} `);
    this.#gate.passOneLine();
    const line = await this.#lines.next();
    if (line.done)
      throw new Failure("The input ended before every question was answered.");
    return line.value.trim();
  }

  async askHidden(question: string): Promise<string> {
    this.#isHidden = true;
    try {
      return await this.ask(question);
    } finally {
      this.#isHidden = false;
      this.#screen.write("\n");
    }
  }

  async confirm(question: string): Promise<boolean> {
    return (await this.ask(`${question} (yes/no):`)).toLowerCase() === "yes";
  }

  [Symbol.dispose](): void {
    this.#reader.close();
    this.#gate.close();
  }
}

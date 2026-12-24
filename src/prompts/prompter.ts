import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { Failure } from "../failure.ts";
import { LineGate } from "./line-gate.ts";

export class Prompter {
  readonly #gate = new LineGate(process.stdin);
  readonly #screen = process.stderr;

  say(text: string): void {
    this.#screen.write(`${text}\n`);
  }

  ask(question: string): Promise<string> {
    return this.#ask(question, (chunk) => void this.#screen.write(chunk));
  }

  async askHidden(question: string): Promise<string> {
    try {
      return await this.#ask(question, () => {});
    } finally {
      this.#screen.write("\n");
    }
  }

  async #ask(
    question: string,
    echo: (chunk: Uint8Array) => void,
  ): Promise<string> {
    this.#screen.write(`${question} `);
    const reader = createInterface({
      input: this.#gate.nextLine(),
      output: new Writable({
        write: (chunk: Uint8Array, _, done) => {
          echo(chunk);
          done();
        },
      }),
      terminal: process.stdin.isTTY === true,
      historySize: 0,
      prompt: `${question} `,
    });
    const line = await new Promise<string | undefined>((resolve) => {
      reader.once("line", resolve);
      reader.once("close", () => resolve(undefined));
    });
    reader.close();
    if (line === undefined)
      throw new Failure("The input ended before every question was answered.");
    return line.trim();
  }

  [Symbol.dispose](): void {
    this.#gate.close();
  }
}

export async function confirm(question: string): Promise<boolean> {
  using prompter = new Prompter();
  const answer = await prompter.ask(`${question} (yes/no):`);
  return answer.toLowerCase() === "yes";
}

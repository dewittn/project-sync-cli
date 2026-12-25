import type { Canvas, Size, View } from "../../src/prompts/canvas.ts";
import type { Key } from "../../src/prompts/keys.ts";
import type { Row } from "../../src/prompts/styled.ts";
import { STOP, type Stop } from "../../src/prompts/terminal.ts";
import { BOARD } from "../../src/review/wording.ts";

export type Reaction = string | Key | Typed | (() => unknown);
export type Script = Iterable<Reaction> | AsyncIterable<Reaction>;
type Typed = { typed: string };

const POINTED = /^ *❯ (\d+) +(.*)$/;
const LISTED = /^ (?: {2}|❯ )(\d+) +(.*)$/;
const MOST_MOVES = 60;

export const RETURN = press("return");
export const ESCAPE = press("escape");
export const DOWN = press("down");
export const UP = press("up");
export const SPACE = press("space", " ");
export const QUIT = press("q", "q");

export function press(name: string, text = ""): Key {
  return { name, text, isCtrl: false, isPasted: false };
}

export function typing(typed: string): Typed {
  return { typed };
}

export class ScriptedCanvas implements Canvas {
  readonly frames: string[] = [];
  readonly size: Size;
  isStopped = false;
  isAsking = false;
  isClosed = false;
  rows: Row[] = [];
  readonly #script: AsyncIterator<Reaction>;
  #view: View = () => [];
  #redraws = 0;
  #onRedraw = () => {};
  #onStop = () => {};
  #atStop: View | undefined;

  constructor(script: Script, size: Size = { columns: 140, rows: 60 }) {
    this.#script = follow(script);
    this.size = size;
  }

  get text(): string {
    return this.frames.join("\n");
  }

  get last(): string {
    return this.frames.at(-1) ?? "";
  }

  get labels(): string[] {
    return this.last
      .split("\n")
      .flatMap((line) => LISTED.exec(line)?.[2] ?? []);
  }

  get pointed(): string {
    const row = this.last.split("\n").find((line) => POINTED.test(line));
    return row ?? "";
  }

  drawAt(size: Size): Row[] {
    const rows = this.#view(size);
    this.#view(this.size);
    return rows;
  }

  stop(): void {
    this.isStopped = true;
    if (this.isAsking) this.#onStop();
    else if (this.#atStop) this.#draw(this.#atStop);
  }

  show(view: View, ifStopped: View): void {
    this.#atStop = ifStopped;
    this.#draw(this.isStopped ? ifStopped : view);
  }

  redraw(): void {
    this.#draw(this.#view);
    this.#redraws++;
    this.#onRedraw();
  }

  close(): void {
    this.isClosed = true;
  }

  async ask<T>(
    view: View,
    onKey: (key: Key, answer: (value: T) => void) => void,
  ): Promise<T | Stop> {
    if (this.isStopped) return STOP;
    this.#draw(view);
    const { promise, resolve } = Promise.withResolvers<T | Stop>();
    let isAnswered = false;
    this.isAsking = true;
    const answer = (value: T | Stop) => {
      isAnswered = true;
      this.isAsking = false;
      resolve(value);
    };
    this.#onStop = () => answer(STOP);
    const send = (key: Key) => {
      if (isAnswered) return;
      onKey(key, answer);
      if (!isAnswered) this.#draw(view);
    };
    while (!isAnswered) {
      const { value, done } = await this.#script.next();
      if (done) answer(STOP);
      else await this.#react(value, send);
    }
    return promise;
  }

  async #react(reaction: Reaction, send: (key: Key) => void): Promise<void> {
    if (typeof reaction === "function") await reaction();
    else if (typeof reaction === "string") this.#choose(reaction, send);
    else if ("typed" in reaction) await this.#type(reaction.typed, send);
    else send(reaction);
  }

  #choose(wanted: string, send: (key: Key) => void): void {
    for (let moves = 0; moves < MOST_MOVES; moves++) {
      if (this.pointed.includes(wanted)) return send(RETURN);
      send(DOWN);
    }
    throw new Error(`Nothing to choose holds "${wanted}":\n${this.last}`);
  }

  async #type(text: string, send: (key: Key) => void): Promise<void> {
    const isSearching = this.last.includes(BOARD.searchKeys);
    const letters = Array.from(text);
    const wanted = this.#redraws + letters.length;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#onRedraw = () => {
      if (this.#redraws >= wanted) resolve();
    };
    for (const letter of letters) send(press("", letter));
    if (isSearching && letters.length) await promise;
  }

  #draw(view: View): void {
    this.#view = view;
    this.rows = view(this.size);
    const text = toText(this.rows);
    if (text !== this.last) this.frames.push(text);
  }
}

export function toText(rows: Row[]): string {
  return rows
    .map((row) =>
      row
        .map(({ text }) => text)
        .join("")
        .trimEnd(),
    )
    .join("\n");
}

async function* follow(script: Script): AsyncGenerator<Reaction> {
  yield* script;
}

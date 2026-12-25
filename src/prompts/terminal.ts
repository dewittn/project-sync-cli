import { type Key, Keys } from "./keys.ts";
import { editLine, EMPTY_LINE, type Line } from "./line-editor.ts";
import { addNumber, type Marked, moveMark } from "./numbered-list.ts";
import {
  shorten,
  takeEnd,
  takeStart,
  toSafeText,
  widthOf,
  wrap,
} from "./text-width.ts";

export const STOP = Symbol("stop");
export type Stop = typeof STOP;
export type Choice = { label: string; detail?: string };

export type Screen = {
  readonly isStopped: boolean;
  say: (text: string) => void;
  wait: (text: string, ifStopped: string) => void;
  pick: (
    question: string,
    choices: Choice[],
    marked: number,
  ) => Promise<number | Stop>;
  type: (question: string) => Promise<string | Stop>;
};

export type ScreenWords = {
  howToChoose: string;
  notOnTheList: string;
};

type Asked = { onKey: (key: Key) => void; stop: () => void };

const MAX_COLUMNS = 100;
const DEFAULT_COLUMNS = 80;
const PROMPT = "> ";
const START_OF_LINE = "\r\u001b[K";
const PASTE_ON = "\u001b[?2004h";
const PASTE_OFF = "\u001b[?2004l";
const OLD_INPUT_MS = 50;

export class Terminal implements Screen {
  readonly #keys: Keys;
  readonly #screen = process.stdout;
  readonly #words: ScreenWords;
  #asked: Asked | undefined;
  #isStopped = false;
  #ifStopped = "";

  constructor(words: ScreenWords) {
    this.#words = words;
    this.#keys = new Keys(process.stdin, this.#receive, this.#end);
    this.#screen.on("error", this.#end);
    this.#screen.write(PASTE_ON);
  }

  static isThere(): boolean {
    return process.stdin.isTTY === true && process.stdout.isTTY === true;
  }

  get isStopped(): boolean {
    return this.#isStopped;
  }

  readonly #end = (): void => this.stop();

  stop(): void {
    const isWaiting = !this.#asked && !this.#isStopped;
    this.#isStopped = true;
    if (isWaiting && this.#ifStopped) this.say(this.#ifStopped);
    this.#asked?.stop();
  }

  say(text: string): void {
    const width = Math.min(this.#columns, MAX_COLUMNS);
    this.#screen.write(`${wrap(toSafeText(text), width)}\n`);
  }

  wait(text: string, ifStopped: string): void {
    this.#ifStopped = ifStopped;
    this.say(text);
  }

  async pick(
    question: string,
    choices: Choice[],
    marked: number,
  ): Promise<number | Stop> {
    if (this.#isStopped) return STOP;
    const digits = String(choices.length).length;
    const listed = choices.flatMap(({ label, detail }, index) => [
      `  ${String(index + 1).padStart(digits)}  ${label}`,
      ...(detail ? [`${" ".repeat(digits + 6)}${detail}`] : []),
    ]);
    this.say(
      [
        question,
        ...(question.trim().includes("\n") ? [""] : []),
        ...listed,
        "",
        this.#words.howToChoose,
      ].join("\n"),
    );
    let mark: Marked = { typed: "", index: marked };
    const draw = () => {
      const { typed, index } = mark;
      const text =
        index === undefined
          ? typed && `${typed} ${this.#words.notOnTheList}`
          : `${index + 1}  ${choices[index]!.label}`;
      this.#drawLine(shorten(toSafeText(text), this.#room), "");
    };
    return this.#ask<number>(draw, (key, answer) => {
      if (key.number) {
        mark = addNumber(mark.typed, key.number, choices.length);
        draw();
      } else if (key.isPasted) return;
      if (key.text.toLowerCase() === "q") return this.stop();
      if (isReturn(key)) {
        if (mark.index !== undefined) answer(mark.index);
        return;
      }
      mark = moveMark(mark, key, choices.length);
      draw();
    });
  }

  async type(question: string): Promise<string | Stop> {
    if (this.#isStopped) return STOP;
    this.say(`\n${question}`);
    let line: Line = EMPTY_LINE;
    const draw = () => this.#drawTyped(line);
    return this.#ask<string>(draw, (key, answer) => {
      if (isReturn(key) && !key.isPasted)
        return answer((line.before + line.after).trim());
      line = editLine(line, key);
      draw();
    });
  }

  [Symbol.dispose](): void {
    this.#screen.write(PASTE_OFF);
    this.#keys.close();
    this.#screen.on("error", ignore);
    this.#screen.off("error", this.#end);
  }

  #ask<T>(
    draw: () => void,
    onKey: (key: Key, answer: (value: T) => void) => void,
  ): Promise<T | Stop> {
    return new Promise((resolve) => {
      const end = (value: T | Stop) => {
        if (!this.#asked) return;
        this.#asked = undefined;
        this.#screen.write("\n");
        resolve(value);
      };
      const asked: Asked = { onKey: ignore, stop: () => end(STOP) };
      this.#asked = asked;
      setTimeout(() => {
        if (this.#asked !== asked) return;
        draw();
        asked.onKey = (key) => onKey(key, end);
      }, OLD_INPUT_MS);
    });
  }

  readonly #receive = (key: Key): void => {
    if (key.isCtrl && (key.name === "c" || key.name === "d"))
      return this.stop();
    this.#asked?.onKey(key);
  };

  #drawTyped({ before, after }: Line): void {
    const shown = takeEnd(before, this.#room);
    this.#drawLine(shown, takeStart(after, this.#room - widthOf(shown)));
  }

  #drawLine(before: string, after: string): void {
    const back = widthOf(after);
    this.#screen.write(
      `${START_OF_LINE}${PROMPT}${before}${after}${back ? `\u001b[${back}D` : ""}`,
    );
  }

  get #columns(): number {
    return this.#screen.columns || DEFAULT_COLUMNS;
  }

  get #room(): number {
    return Math.max(this.#columns - PROMPT.length - 1, 1);
  }
}

function ignore(): void {}

function isReturn({ name }: Key): boolean {
  return name === "return" || name === "enter";
}

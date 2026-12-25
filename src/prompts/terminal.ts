import {
  type Canvas,
  CLOSE_CANVAS,
  OPEN_CANVAS,
  toFrame,
  type View,
} from "./canvas.ts";
import { type Key, Keys } from "./keys.ts";
import { isReturn } from "./menu.ts";
import { ReturnGate, TOO_SOON_MS } from "./return-gate.ts";
import { help } from "./styled.ts";
import { addNumber, type Marked, moveMark } from "./numbered-list.ts";
import { shorten, toSafeText, wrap } from "./text-width.ts";

export const STOP = Symbol("stop");
export type Stop = typeof STOP;
export type Choice = { label: string };

export type Screen = {
  readonly isStopped: boolean;
  say: (text: string) => void;
  pick: (
    question: string,
    choices: Choice[],
    marked: number,
  ) => Promise<number | Stop>;
  openCanvas: (hasColour: boolean) => Canvas;
};

export type ScreenWords = {
  howToChoose: string;
  notOnTheList: string;
  tooSoon: string;
};

type OnKey<T> = (key: Key, answer: (value: T) => void) => void;
type Asked = { onKey: (key: Key) => void; stop: () => void };

const MAX_COLUMNS = 100;
const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;
const PROMPT = "> ";
const START_OF_LINE = "\r\u001b[K";
const PASTE_ON = "\u001b[?2004h";
const PASTE_OFF = "\u001b[?2004l";
const OLD_INPUT_MS = 50;

export class Terminal implements Screen {
  readonly #keys: Keys;
  readonly #returns = new ReturnGate();
  readonly #screen = process.stdout;
  readonly #words: ScreenWords;
  #asked: Asked | undefined;
  #isStopped = false;
  #closeCanvas: (() => void) | undefined;
  #stopCanvas: (() => void) | undefined;
  #sayTooSoon: (() => void) | undefined;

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
    this.#returns.flush();
    const isWaiting = !this.#asked && !this.#isStopped;
    this.#isStopped = true;
    if (isWaiting) this.#stopCanvas?.();
    this.#asked?.stop();
  }

  say(text: string): void {
    const width = Math.min(this.#columns, MAX_COLUMNS);
    this.#screen.write(`${wrap(toSafeText(text), width)}\n`);
  }

  async pick(
    question: string,
    choices: Choice[],
    marked: number,
  ): Promise<number | Stop> {
    if (this.#isStopped) return STOP;
    const digits = String(choices.length).length;
    const listed = choices.map(
      ({ label }, index) => `  ${String(index + 1).padStart(digits)}  ${label}`,
    );
    this.say([question, ...listed, "", this.#words.howToChoose].join("\n"));
    let mark: Marked = { typed: "", index: marked };
    const draw = () => {
      const { typed, index } = mark;
      const text =
        index === undefined
          ? typed && `${typed} ${this.#words.notOnTheList}`
          : `${index + 1}  ${choices[index]!.label}`;
      this.#screen.write(
        `${START_OF_LINE}${PROMPT}${shorten(toSafeText(text), this.#room)}`,
      );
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

  openCanvas(hasColour: boolean): Canvas {
    let view: View = () => [];
    let atStop: View | undefined;
    const size = () => ({
      columns: this.#columns,
      rows: this.#screen.rows || DEFAULT_ROWS,
    });
    let tooSoon: ReturnType<typeof setTimeout> | undefined;
    const draw: View = (now) =>
      tooSoon
        ? [...view(now).slice(0, -1), [help(` ${this.#words.tooSoon}`)]]
        : view(now);
    const redraw = () => this.#screen.write(toFrame(draw, size(), hasColour));
    const forget = () => {
      clearTimeout(tooSoon);
      tooSoon = undefined;
    };
    this.#sayTooSoon = () => {
      forget();
      tooSoon = setTimeout(() => {
        forget();
        redraw();
      }, TOO_SOON_MS);
      redraw();
    };
    const show = (next: View) => {
      forget();
      view = next;
      redraw();
    };
    this.#screen.write(OPEN_CANVAS);
    this.#screen.on("resize", redraw);
    this.#stopCanvas = () => atStop && show(atStop);
    this.#closeCanvas = () => {
      forget();
      this.#sayTooSoon = undefined;
      this.#screen.off("resize", redraw);
      this.#screen.write(CLOSE_CANVAS);
      this.#closeCanvas = undefined;
      this.#stopCanvas = undefined;
    };
    const isStopped = () => this.#isStopped;
    return {
      get isStopped() {
        return isStopped();
      },
      show: (next, ifStopped) => {
        atStop = ifStopped;
        show(isStopped() ? ifStopped : next);
      },
      ask: <T>(next: View, onKey: OnKey<T>) => {
        if (isStopped()) return Promise.resolve(STOP);
        atStop = undefined;
        return this.#ask<T>(
          () => show(next),
          (key, answer) => {
            forget();
            onKey(key, answer);
            redraw();
          },
          "",
        );
      },
      redraw,
      close: () => this.#closeCanvas?.(),
    };
  }

  [Symbol.dispose](): void {
    this.#closeCanvas?.();
    this.#screen.write(PASTE_OFF);
    this.#keys.close();
    this.#returns.close();
    this.#screen.on("error", ignore);
    this.#screen.off("error", this.#end);
  }

  #ask<T>(draw: () => void, onKey: OnKey<T>, ending = "\n"): Promise<T | Stop> {
    return new Promise((resolve) => {
      const end = (value: T | Stop) => {
        if (!this.#asked) return;
        this.#asked = undefined;
        this.#screen.write(ending);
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
    const asked = this.#asked;
    const onKey = asked?.onKey;
    const passed = this.#returns.pass(key, () => {
      if (asked && this.#asked === asked && asked.onKey === onKey)
        asked.onKey(key);
    });
    if (passed === "ignored" && asked && onKey !== ignore) this.#sayTooSoon?.();
  };

  get #columns(): number {
    return this.#screen.columns || DEFAULT_COLUMNS;
  }

  get #room(): number {
    return Math.max(this.#columns - PROMPT.length - 1, 1);
  }
}

function ignore(): void {}

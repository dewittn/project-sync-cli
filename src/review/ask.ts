import type { Candidate } from "../planning/plan.ts";
import type { Canvas, Size } from "../prompts/canvas.ts";
import type { Key } from "../prompts/keys.ts";
import { editLine, EMPTY_LINE, type Line } from "../prompts/line-editor.ts";
import { isReturn, type Pointer, pointAt, pressKey } from "../prompts/menu.ts";
import type { Row } from "../prompts/styled.ts";
import { STOP, type Stop } from "../prompts/terminal.ts";
import type { Answer, Step } from "./answers.ts";
import {
  type Chooser,
  drawQuestion,
  drawWhole,
  drawWholePreview,
  howMuchIsSeen,
  type Question,
  type Seen,
} from "./draw.ts";
import { type Preview, previewOf } from "./preview.ts";
import type { Item, Review } from "./review.ts";
import {
  BOARD,
  type Label,
  labelFound,
  labelStep,
  sayConfirm,
  sayFound,
  sayMatter,
  sayQuestion,
  sayTitle,
  WORDS,
} from "./wording.ts";

export type Asking = {
  review: Review;
  canvas: Canvas;
  decisionsFile: string;
  hide: (text: string) => string;
};

type Ready = { preview: Preview; answer: Answer | null };
type Chosen = { index: number; seen: Seen };
type Asked = Pick<Question, "title" | "matter" | "asked">;

export const BACK = Symbol("back");
type Back = typeof BACK;
type Typed = { text: string } | "open" | Back;
type Picked = Answer | { kind: "skip" } | Stop | Back;

const PAGE = 10;

export async function answerItem(item: Item, tools: Asking): Promise<Picked> {
  const { hide, canvas } = tools;
  const question = sayQuestion(item);
  const asked: Asked = {
    title: hide(sayTitle(item.queued.issue)),
    matter: hide(sayMatter(item)),
    asked: question && hide(question),
  };
  const { steps } = item;
  const ready = await Promise.all(
    steps.map((one) => prepare(item, one, tools)),
  );
  const labels = steps.map((step) => hideAll(labelStep(item, step), hide));
  let pointer = pointAt(0);
  while (!canvas.isStopped) {
    const chosen = await pickFrom(
      () => ({ kind: "menu", labels, index: pointer.index }),
      (at) => ready[at]!.preview,
      pointer,
      (next) => (pointer = next),
      asked,
      tools,
    );
    if (chosen === STOP || chosen === BACK) return chosen;
    const { index, seen } = chosen;
    const picked = await complete(
      item,
      steps[index]!,
      ready[index]!,
      seen,
      asked,
      tools,
    );
    if (picked !== BACK) return picked;
  }
  return STOP;
}

async function pickFrom(
  chooser: () => Chooser & { kind: "menu" },
  previewAt: (index: number) => Preview,
  start: Pointer,
  onMove: (pointer: Pointer) => void,
  asked: Asked,
  tools: Asking,
): Promise<Chosen | Stop | Back> {
  const { canvas } = tools;
  let pointer = start;
  let seen: Seen = "not all";
  const { length } = chooser().labels;
  for (;;) {
    const picked = await canvas.ask<Chosen | "open" | Stop | Back>(
      (size) => {
        const question = {
          ...asked,
          chooser: chooser(),
          preview: previewAt(pointer.index),
        };
        seen = howMuchIsSeen(question, size);
        return drawQuestion(question)(size);
      },
      (key, answer) => {
        const { pointer: next, pressed } = pressKey(pointer, key, length);
        if (next.index !== pointer.index) seen = "not all";
        pointer = next;
        onMove(next);
        if (pressed === "end") return answer(STOP);
        if (pressed === "back") return answer(BACK);
        if (pressed === "open") return answer("open");
        const { isRefused } = previewAt(pointer.index);
        if (pressed === "choose" && !isRefused)
          answer({ index: pointer.index, seen });
      },
    );
    if (picked !== "open") return picked;
    const read = await readPreview(previewAt(pointer.index), tools);
    if (read === STOP) return STOP;
  }
}

function readPreview(preview: Preview, tools: Asking): Promise<Back | Stop> {
  return readWhole((width) => drawWholePreview(preview, width), tools);
}

function isTab({ name, isPasted }: Key): boolean {
  return name === "tab" && !isPasted;
}

export function readWhole(
  content: (width: number) => Row[],
  { canvas }: Asking,
): Promise<Back | Stop> {
  const scroll = { top: 0 };
  return canvas.ask<Back | Stop>(drawWhole(content, scroll), (key, answer) => {
    if (key.isPasted) return;
    if (key.text.toLowerCase() === "q") return answer(STOP);
    if (key.name === "escape" || isReturn(key)) return answer(BACK);
    scroll.top = Math.max(scroll.top + scrollBy(key), 0);
  });
}

function scrollBy({ name, text }: Key): number {
  if (name === "down" || text === "j") return 1;
  if (name === "up" || text === "k") return -1;
  if (name === "pagedown" || text === " ") return PAGE;
  return name === "pageup" ? -PAGE : 0;
}

async function complete(
  item: Item,
  step: Step,
  ready: Ready,
  seen: Seen,
  asked: Asked,
  tools: Asking,
): Promise<Picked> {
  if (step.kind === "skip") return { kind: "skip" };
  if (step.kind === "search") return search(item, asked, tools);
  if (step.kind === "type a text") return typeText(item, asked, tools);
  return confirm(step, ready, seen, asked, tools);
}

async function confirm(
  { kind }: Step,
  { preview, answer }: Ready,
  seen: Seen,
  asked: Asked,
  tools: Asking,
): Promise<Picked> {
  const isUnseen =
    seen === "not all"
      ? preview.loses !== null
      : seen === "all but some text" && preview.loses === "text";
  const heading =
    preview.confirm ?? (isUnseen ? sayConfirm("overwrite", kind) : null);
  if (heading === null) return asSeen(answer!, seen);
  let pointer = pointAt(1);
  const picked = await pickFrom(
    () => ({
      kind: "menu",
      heading,
      labels: [{ text: BOARD.yes }, { text: BOARD.no }],
      index: pointer.index,
    }),
    () => preview,
    pointer,
    (next) => (pointer = next),
    asked,
    tools,
  );
  if (picked === STOP || picked === BACK) return picked;
  return picked.index === 0 ? asSeen(answer!, picked.seen) : BACK;
}

function asSeen(answer: Answer, seen: Seen): Answer {
  return seen === "not all" ? { ...answer, listed: [] } : answer;
}

async function search(
  item: Item,
  asked: Asked,
  tools: Asking,
): Promise<Picked> {
  const { canvas } = tools;
  const list = new FoundList(item, asked, tools);
  await list.filter();
  while (!canvas.isStopped) {
    const picked = await canvas.ask<Candidate | "open" | Back>(
      list.draw,
      (key, answer) => {
        if (key.name === "escape") return answer(BACK);
        if (isTab(key)) return list.preview && answer("open");
        if (!isReturn(key) || key.isPasted) return list.press(key);
        const { pointed } = list;
        if (pointed?.canLink) answer(pointed);
      },
    );
    if (picked === STOP || picked === BACK) return picked;
    if (picked === "open") {
      const read = await readPreview(list.preview!, tools);
      if (read === STOP) return STOP;
      continue;
    }
    const step = { kind: "link" as const, candidate: picked };
    const ready = await prepare(item, step, tools);
    if (ready.preview.isRefused) continue;
    const answer = await confirm(step, ready, list.seen, asked, tools);
    if (answer !== BACK) return answer;
  }
  return STOP;
}

class FoundList {
  readonly #item: Item;
  readonly #asked: Asked;
  readonly #tools: Asking;
  readonly #previews = new Map<Candidate, Preview>();
  #line: Line = EMPTY_LINE;
  #found: Candidate[] = [];
  #labels: Label[] = [];
  #hint = "";
  #pointer = pointAt(0);
  #seen: Seen = "not all";

  constructor(item: Item, asked: Asked, tools: Asking) {
    this.#item = item;
    this.#asked = asked;
    this.#tools = tools;
  }

  get pointed(): Candidate | undefined {
    return this.#found[this.#pointer.index];
  }

  get preview(): Preview | null {
    return (this.pointed && this.#previews.get(this.pointed)) ?? null;
  }

  get seen(): Seen {
    return this.#seen;
  }

  async filter(): Promise<void> {
    const { review, canvas, hide } = this.#tools;
    const result = review.search(
      this.#item,
      this.#line.before + this.#line.after,
    );
    this.#found = result.found;
    this.#labels = result.found.map((one) =>
      hideAll(labelFound(one, one.canLink ? null : review.holderOf(one)), hide),
    );
    this.#hint = result.found.length ? sayFound(result) : BOARD.noneFound;
    this.#pointer = pointAt(0);
    for (const candidate of result.found) {
      const step = { kind: "link" as const, candidate };
      const { preview } = await prepare(this.#item, step, this.#tools);
      this.#previews.set(candidate, preview);
    }
    canvas.redraw();
  }

  press(key: Key): void {
    if (key.name === "up" || key.name === "down") {
      const { length } = this.#found;
      if (length)
        ({ pointer: this.#pointer } = pressKey(this.#pointer, key, length));
      return;
    }
    const { before, after } = this.#line;
    this.#line = editLine(this.#line, key);
    if (this.#line.before + this.#line.after !== before + after)
      void this.filter();
  }

  readonly draw = (size: Size): Row[] => {
    const question: Question = {
      ...this.#asked,
      chooser: {
        kind: "search",
        line: this.#line,
        index: this.#pointer.index,
        hint: this.#hint,
        labels: this.#labels,
      },
      preview: this.preview,
    };
    this.#seen = howMuchIsSeen(question, size);
    return drawQuestion(question)(size);
  };
}

async function typeText(
  item: Item,
  asked: Asked,
  tools: Asking,
): Promise<Picked> {
  const { review, canvas } = tools;
  let seen: Seen = "not all";
  let line: Line = EMPTY_LINE;
  let problem: string | undefined;
  const base = await previewOf(review, item, { kind: "type a text" }, "");
  const { merged } = base.preview;
  const preview = {
    ...base.preview,
    merged: merged && { ...merged, keepsNote: false, keepsGoal: false },
  };
  const text = () => (line.before + line.after).trim();
  const view = (size: Size) => {
    const question: Question = {
      ...asked,
      chooser: { kind: "text", line },
      preview,
      problem,
    };
    seen = merged ? howMuchIsSeen(question, size) : "all but some text";
    return drawQuestion(question)(size);
  };
  const onKey = (key: Key, answer: (typed: Typed) => void) => {
    if (key.name === "escape") return answer(BACK);
    if (isTab(key)) return answer("open");
    if (isReturn(key) && !key.isPasted) {
      const found = review.problemWith(text());
      if (!found) return answer({ text: text() });
      problem = found === "secret" ? WORDS.secret : WORDS.noWords;
      return;
    }
    problem = undefined;
    line = editLine(line, key);
  };
  let typed = await canvas.ask<Typed>(view, onKey);
  while (typed === "open") {
    if ((await readPreview(preview, tools)) === STOP) return STOP;
    typed = await canvas.ask<Typed>(view, onKey);
  }
  if (typed === STOP || typed === BACK) return typed;
  const step = { kind: "text" as const, ...typed, from: "owner" as const };
  return confirm(step, await prepare(item, step, tools), seen, asked, tools);
}

async function prepare(
  item: Item,
  step: Step,
  { review, decisionsFile, hide }: Asking,
): Promise<Ready> {
  const { preview, answer } = await previewOf(
    review,
    item,
    step,
    decisionsFile,
  );
  const isSecret =
    step.kind === "text" && review.problemWith(step.text) === "secret";
  return {
    preview: {
      ...hideAll(preview, hide),
      ...(isSecret ? { isRefused: true, says: [WORDS.secret] } : {}),
    },
    answer,
  };
}

function hideAll<T>(value: T, hide: (text: string) => string): T {
  if (typeof value === "string") return hide(value) as T;
  if (Array.isArray(value))
    return value.map((one: unknown) => hideAll(one, hide)) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, one]) => [name, hideAll(one, hide)]),
  ) as T;
}

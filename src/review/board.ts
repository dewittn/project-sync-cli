import type { Key } from "../prompts/keys.ts";
import { type Pointer, pointAt, pressKey } from "../prompts/menu.ts";
import type { Review } from "./review.ts";
import { BOARD, type Group, GROUPS, sayDetail, sayTitle } from "./wording.ts";

export type Entry = {
  id: string;
  number: number;
  group: Group;
  title: string;
  detail: string;
  state: "open" | "later" | "done";
  outcome: string;
};

const ORDER = Object.keys(GROUPS) as Group[];

export class Board {
  readonly isTrial: boolean;
  readonly #review: Review;
  readonly #hide: (text: string) => string;
  #entries: Entry[] = [];
  #pointer: Pointer = pointAt(0);
  #isTypedDone = false;

  constructor(
    review: Review,
    hide: (text: string) => string,
    isTrial: boolean,
  ) {
    this.#review = review;
    this.#hide = hide;
    this.isTrial = isTrial;
  }

  get entries(): Entry[] {
    return this.#entries;
  }

  get pointer(): string | undefined {
    return this.#entries[this.#pointer.index]?.id;
  }

  refresh(): void {
    const listed = this.#review.list();
    const known = new Map(this.#entries.map((entry) => [entry.id, entry]));
    const current = new Set(listed.map(({ queued }) => queued.id));
    const added: string[] = [];
    for (const { queued, waitsFor } of listed) {
      const { id, issue, question } = queued;
      const old = known.get(id);
      if (!old) added.push(id);
      const isReopened = old?.state === "done";
      known.set(id, {
        id,
        number: old?.number ?? 0,
        group:
          old?.group ?? (question === null || waitsFor ? issue.kind : "asked"),
        title: this.#hide(sayTitle(issue)),
        detail: this.#hide(sayDetail(issue, question, waitsFor)),
        state: !old || isReopened ? "open" : old.state,
        outcome: "",
      });
    }
    const pointed = this.pointer;
    this.#entries = [...known.values()]
      .map((entry) =>
        current.has(entry.id) || entry.state === "done"
          ? entry
          : { ...entry, state: "done" as const, outcome: BOARD.settled },
      )
      .toSorted((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group))
      .map((entry, index) => ({ ...entry, number: index + 1 }));
    this.#pointTo(pointed);
    if (known.size > added.length && added.length) this.#pointTo(added[0]);
    if (!this.#isOpen(this.#pointer.index)) this.#moveOn();
  }

  finish(id: string, outcome: string): void {
    this.#change(id, { state: "done", outcome: this.#hide(outcome) });
  }

  leave(id: string): void {
    this.#change(id, { state: "later" });
    this.#moveOn();
  }

  press(key: Key): "choose" | "open" | "end" | null {
    const { pointer, pressed } = pressKey(
      this.#pointer,
      key,
      this.#entries.length,
    );
    if (pressed === "end" || pressed === "open") return pressed;
    if (pressed === "choose") {
      const isTypedDone = this.#isTypedDone && !key.number;
      if (isTypedDone || !this.#isOpen(pointer.index)) return null;
      this.#pointer = pointer;
      return "choose";
    }
    if (pointer === this.#pointer) return null;
    this.#isTypedDone = false;
    if (this.#isOpen(pointer.index)) {
      this.#pointer = pointer;
      return null;
    }
    if (pointer.typed) {
      this.#isTypedDone = true;
      this.#pointer = { ...pointer, index: this.#pointer.index };
      return null;
    }
    if (key.name === "up" || key.text === "k" || key.name === "end")
      this.#pointer = pointAt(this.#nextOpen(pointer.index, -1));
    else this.#pointer = pointAt(this.#nextOpen(pointer.index, 1));
    return null;
  }

  #change(id: string, change: Partial<Entry>): void {
    this.#entries = this.#entries.map((entry) =>
      entry.id === id ? { ...entry, ...change } : entry,
    );
  }

  #pointTo(id: string | undefined): void {
    const index = this.#entries.findIndex((entry) => entry.id === id);
    this.#pointer = pointAt(Math.max(index, 0));
  }

  #moveOn(): void {
    const { length } = this.#entries;
    const { index } = this.#pointer;
    const after = Array.from({ length }, (_, step) => (index + step) % length);
    const isNew = (at: number) => this.#entries[at]!.state === "open";
    this.#pointer = pointAt(
      after.find(isNew) ?? after.find((at) => this.#isOpen(at)) ?? 0,
    );
  }

  #nextOpen(from: number, step: 1 | -1): number {
    const { length } = this.#entries;
    for (let passed = 0; passed < length; passed++) {
      const at = (from + step * passed + length * length) % length;
      if (this.#isOpen(at)) return at;
    }
    return from;
  }

  #isOpen(index: number): boolean {
    const entry = this.#entries[index];
    return entry !== undefined && entry.state !== "done";
  }
}

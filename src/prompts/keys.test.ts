import { expect, test } from "bun:test";
import type { Key } from "./keys.ts";
import { editLine, EMPTY_LINE, type Line } from "./line-editor.ts";
import { type Marked, moveMark } from "./numbered-list.ts";

function key(name: string, text = "", isCtrl = false): Key {
  return { name, text, isCtrl, isPasted: false };
}

function edit(keys: Key[], start: Line = EMPTY_LINE): string {
  const { before, after } = keys.reduce(editLine, start);
  return `${before}|${after}`;
}

function mark(keys: Key[], count: number): Marked["index"] {
  return keys.reduce((marked, one) => moveMark(marked, one, count), {
    typed: "",
    index: count - 1,
  } as Marked).index;
}

const typed = (text: string) => Array.from(text, (one) => key("", one));

test("a line is typed and corrected by whole letters", () => {
  expect(edit(typed("lute"))).toBe("lute|");
  expect(edit([...typed("a👩‍🌾"), key("backspace")])).toBe("a|");
  expect(edit([...typed("ab"), key("left"), key("", "x")])).toBe("ax|b");
  expect(edit([...typed("ab"), key("home"), key("delete")])).toBe("|b");
  expect(edit([...typed("ab"), key("home"), key("right")])).toBe("a|b");
  expect(edit([...typed("ab"), key("home"), key("end")])).toBe("ab|");
  expect(edit([...typed("one two"), key("w", "", true)])).toBe("one |");
  expect(edit([...typed("one"), key("u", "", true)])).toBe("|");
  expect(edit([key("left"), key("backspace"), key("delete")])).toBe("|");
});

test("pasted line breaks become spaces, and control characters are left out", () => {
  expect(edit(typed("a\rb\nc\u001bd"))).toBe("a b cd|");
});

test("numbers and arrows choose, also from ten choices or more", () => {
  expect(mark(typed("2"), 5)).toBe(1);
  expect(mark(typed("12"), 12)).toBe(11);
  expect(mark(typed("12"), 5)).toBe(1);
  expect(mark(typed("9"), 5)).toBeUndefined();
  expect(mark(typed("0"), 5)).toBeUndefined();
  expect(mark([...typed("12"), key("backspace")], 12)).toBe(0);
  expect(mark([key("down")], 5)).toBe(0);
  expect(mark([key("up")], 5)).toBe(3);
  expect(mark([...typed("9"), key("up")], 5)).toBe(4);
  expect(mark(typed("x"), 5)).toBe(4);
});

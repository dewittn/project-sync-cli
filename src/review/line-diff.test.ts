import { expect, test } from "bun:test";
import { compareLines, linesOf, losesLines } from "./line-diff.ts";

function show(now: string, then: string): string[] {
  const signs = { same: " ", old: "-", new: "+" };
  return compareLines(now, then).map(({ mark, text }) => signs[mark] + text);
}

test("lines that stay, go and come are told apart, in the order of the text", () => {
  expect(show("one\ntwo\nthree", "one\nthree\nfour")).toEqual([
    " one",
    "-two",
    " three",
    "+four",
  ]);
  expect(show("", "one")).toEqual(["+one"]);
  expect(show("one", "")).toEqual(["-one"]);
});

test("line endings, accents written in two ways, and space around the text are no change", () => {
  expect(show("\nDe\u0301ja\r\nvu\n\n", "D\u00e9ja\nvu")).toEqual([
    " D\u00e9ja",
    " vu",
  ]);
  expect(linesOf("a\n\n  \nb")).toEqual(["a", "b"]);
});

test("a line that only moves in or out is lost and new, and keeps its spaces", () => {
  expect(show("- a\n    - b", "- a\n- b")).toEqual([
    " - a",
    "-    - b",
    "+- b",
  ]);
  expect(show("a\n\tb  ", "a\nb\nc")).toEqual([" a", "-→ b··", "+b", "+c"]);
});

test("empty lines are marked when nothing next to them tells of the change", () => {
  expect(show("a\n\n\nb", "a\nb")).toEqual([" a", "-", "-", " b"]);
  expect(show("a\nb", "a\n\nb")).toEqual([" a", "+", " b"]);
  expect(show("a\n\nb", "a\n\nb\n\nc")).toEqual([" a", " b", "+c"]);
  expect(losesLines("a\n\nb", "a\nb")).toBe(true);
});

test("a text only loses lines when one of them is gone", () => {
  expect(losesLines("one", "one\ntwo")).toBe(false);
  expect(losesLines("one\ntwo", "two")).toBe(true);
});

test("texts too long to compare are shown as replaced as a whole", () => {
  const long = Array.from({ length: 401 }, (_, line) => `${line}`).join("\n");
  const marks = compareLines(long, "0").map(({ mark }) => mark);
  expect(marks.filter((mark) => mark === "old")).toHaveLength(401);
  expect(marks.at(-1)).toBe("new");
});

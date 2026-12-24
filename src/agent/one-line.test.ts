import { expect, test } from "bun:test";
import { firstLine, toOneLine } from "./one-line.ts";

test("line breaks and control characters become one space", () => {
  expect(toOneLine(" a\r\n\tb\u2028c\u0085d\u001b[31m ")).toBe("a b c d [31m");
});

test.each([
  ["", ""],
  [" \n\t\n", ""],
  ["\n\n  First  line \nSecond", "First line"],
  ["First\u2028Second", "First"],
  ["a".repeat(120), "a".repeat(120)],
  ["a".repeat(121), `${"a".repeat(119)}…`],
  [`${"a".repeat(118)} ${"b".repeat(9)}`, `${"a".repeat(118)}…`],
  ["🚲".repeat(121), `${"🚲".repeat(119)}…`],
])("the first line of %j is short and whole", (text, expected) => {
  expect(firstLine(text)).toBe(expected);
});

import { expect, test } from "bun:test";
import { isMissingText, PLACEHOLDERS } from "./required-text.ts";

test.each([
  undefined,
  "",
  " \n",
  ...Object.values(PLACEHOLDERS),
  " <why> ",
  "<\u200bwhy>",
  "<...>",
  "...",
  "?!",
  "\u200b",
  "\u3164\u2800",
])("%j counts as missing", (text) => {
  expect(isMissingText(text)).toBe(true);
});

test.each(["<same words>", "why", "<why not>", "a <why> b"])(
  "%j counts as a text",
  (text) => {
    expect(isMissingText(text)).toBe(false);
  },
);

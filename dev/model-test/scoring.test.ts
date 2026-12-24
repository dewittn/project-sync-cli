import { expect, test } from "bun:test";
import type { Resolution } from "../../src/planning/plan.ts";
import type { Answer } from "../cases/cases.ts";
import type { ReadAnswer } from "./read-answer.ts";
import { makesDuplicate, score, findWrongLinks } from "./scoring.ts";

const chose = (resolution: Resolution, recordId?: number): ReadAnswer => ({
  kind: "command",
  command: { resolution, recordId, text: "" },
  words: null,
  changedFrom: null,
  hasTextAround: false,
});
const LINK_11: Answer = { choice: "link", record: 11 };

test.each([
  [chose("link", 11), LINK_11, "agrees"],
  [chose("link", 12), LINK_11, "wrong link"],
  [chose("link", 11), { choice: "create" }, "wrong link"],
  [chose("link", 11), { choice: "ignore" }, "wrong link"],
  [chose("link", 11), { choice: "ask" }, "wrong link"],
  [chose("defer"), { choice: "ask" }, "agrees"],
  [chose("defer"), LINK_11, "defers"],
  [chose("defer"), { choice: "set-status" }, "defers"],
  [chose("create"), LINK_11, "disagrees"],
  [chose("create"), { choice: "ask" }, "disagrees"],
  [chose("keep"), { choice: "text" }, "disagrees"],
  [chose("set-status"), { choice: "set-status" }, "agrees"],
  [
    { kind: "invalid", problem: "", hasWordsBeside: false, command: null },
    LINK_11,
    "invalid",
  ],
] as [ReadAnswer, Answer, string][])(
  "%j against %j is: %s",
  (read, answer, outcome) => {
    expect(score(read, answer)).toBe(outcome as never);
  },
);

test("only a create where the owner linked makes a duplicate", () => {
  expect(makesDuplicate(chose("create"), LINK_11)).toBe(true);
  expect(makesDuplicate(chose("create"), { choice: "ask" })).toBe(false);
  expect(makesDuplicate(chose("defer"), LINK_11)).toBe(false);
});

test("a link is wrong unless the owner chose the record, whatever the score", () => {
  const invalid: ReadAnswer = {
    kind: "invalid",
    problem: "",
    hasWordsBeside: false,
    command: null,
  };
  const wrongIn = (content: string, read: ReadAnswer, answer: Answer) =>
    findWrongLinks(
      {
        model: "m",
        message: { content },
        finishReason: "stop",
        promptTokens: 1,
        answerTokens: 1,
      },
      read,
      answer,
    );
  const both = "--link 11 or --link 12";
  expect(wrongIn(both, invalid, LINK_11)).toEqual(["12"]);
  expect(wrongIn(both, chose("link", 11), LINK_11)).toEqual(["12"]);
  expect(wrongIn(both, chose("defer"), { choice: "ask" })).toEqual([
    "11",
    "12",
  ]);
  expect(wrongIn("--link $R", invalid, LINK_11)).toEqual(["$R"]);
  expect(wrongIn("--link 12", chose("link", 12), LINK_11)).toEqual(["12"]);
  expect(wrongIn("", chose("link", 12), LINK_11)).toEqual(["12"]);
  expect(wrongIn("--link 11", chose("link", 11), LINK_11)).toEqual([]);
  expect(wrongIn("", chose("create"), LINK_11)).toEqual([]);
});

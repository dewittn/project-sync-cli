import { expect, test } from "bun:test";
import { haveSameTags, withStatusTag } from "./status-tags.ts";

const STATUSES = ["Backlog", "On Deck", "2) Stones"];

test.each<[string[], string, string[]]>([
  [[], "Backlog", ["Backlog"]],
  [["On Deck"], "Backlog", ["Backlog"]],
  [["Backlog", "2) Stones"], "2) Stones", ["2) Stones"]],
  [
    ["Outdoors", "on deck", "Urgent"],
    "Backlog",
    ["Outdoors", "Urgent", "Backlog"],
  ],
  [["backlog", "Outdoors"], "Backlog", ["backlog", "Outdoors"]],
  [["Outdoors"], "Not listed", ["Outdoors", "Not listed"]],
])("%j with the status %s becomes %j", (tags, status, wanted) => {
  expect(withStatusTag(tags, status, STATUSES)).toEqual(wanted);
});

test("tags are the same in any order and letter case", () => {
  expect(haveSameTags(["a", "B"], ["b", "A"])).toBe(true);
  expect(haveSameTags(["a"], ["a", "b"])).toBe(false);
  expect(haveSameTags(["a", "b"], ["a"])).toBe(false);
});

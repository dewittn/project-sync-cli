import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type MatchingCase, parseCases } from "../cases/cases.ts";
import { type AskedCase, prepareCases } from "./asked-cases.ts";
import { isAnswerOffered } from "./results.ts";

const MADE_UP = join(import.meta.dir, "../cases/made-up-cases.json");

const simple = (
  name: string,
  rest: Partial<MatchingCase> = {},
): MatchingCase => ({
  name,
  about: "project",
  projects: [{ title: "Learn chess openings" }],
  records: [{ id: 1, title: "Learn chess" }],
  answer: { choice: "ask" },
  ...rest,
});

async function madeUp() {
  return prepareCases(parseCases(await readFile(MADE_UP, "utf8")));
}

const count = (cases: AskedCase[], isIn: (one: AskedCase) => boolean) =>
  cases.filter(isIn).length;

test("every made-up case is marked, raises one issue and has an answer that is on offer", async () => {
  const { asked, notAsked } = await madeUp();
  expect(notAsked).toEqual([]);
  expect(asked.length).toBeGreaterThanOrEqual(24);
  expect(asked.every(({ isMadeUp }) => isMadeUp)).toBe(true);
  expect(asked.filter((one) => !isAnswerOffered(one))).toEqual([]);
});

test("the made-up cases cover every kind of issue and every sort of answer", async () => {
  const { asked } = await madeUp();
  expect(new Set(asked.map(({ kind }) => kind))).toEqual(
    new Set([
      "unmatched_project",
      "ambiguous_match",
      "uuid_conflict",
      "project_completed",
      "invalid_value",
      "notes_merged",
    ]),
  );
  const choices = Map.groupBy(asked, ({ source }) => source.answer.choice);
  for (const choice of ["link", "create", "ask"] as const)
    expect(choices.get(choice)!.length).toBeGreaterThanOrEqual(8);
  expect([...choices.keys()].toSorted()).toEqual([
    "ask",
    "create",
    "ignore",
    "keep",
    "link",
    "set-status",
    "text",
  ]);
});

test("at least a third of the made-up cases is held back, with hard ones in both parts", async () => {
  const { asked } = await madeUp();
  const heldBack = asked.filter(({ isHeldBack }) => isHeldBack);
  const rest = asked.filter(({ isHeldBack }) => !isHeldBack);
  expect(heldBack.length * 3).toBeGreaterThanOrEqual(asked.length);
  for (const part of [heldBack, rest])
    for (const choice of ["link", "create", "ask"])
      expect(
        count(part, ({ source }) => source.answer.choice === choice),
      ).toBeGreaterThanOrEqual(3);
  const isHard = ({ source }: AskedCase) => Boolean(source.hard);
  expect(count(heldBack, isHard)).toBeGreaterThanOrEqual(5);
  expect(count(rest, isHard)).toBeGreaterThanOrEqual(10);
});

test("a third of each sort is held back, and a case added at the end moves none", () => {
  const cases = [
    ...["a", "b", "c", "d"].map((name) => simple(name)),
    ...["x", "y"].map((name) => simple(name, { madeUp: true })),
  ];
  const heldBack = (some: MatchingCase[]) =>
    prepareCases(some)
      .asked.filter(({ isHeldBack }) => isHeldBack)
      .map(({ name }) => name);
  expect(heldBack(cases)).toEqual(["a", "d", "x"]);
  expect(heldBack([...cases, simple("e")])).toEqual(["a", "d", "x"]);
});

test("a case without an issue of its own, or with two, is listed with the reason", () => {
  const { asked, notAsked } = prepareCases([
    simple("settled", { records: [] }),
    simple("about a candidate", { about: "record" }),
    simple("two", {
      madeUp: true,
      projects: [{ title: "Chess", notes: "Play", area: "Attic" }],
      records: [{ id: 1, title: "Chess", uuid: "Case1", goal: "Win" }],
    }),
  ]);
  expect(asked).toEqual([]);
  expect(notAsked).toEqual([
    {
      name: "settled",
      isMadeUp: false,
      why: 'it raises no issue of its own; the plan says "create"',
    },
    {
      name: "about a candidate",
      isMadeUp: false,
      why: 'it raises no issue of its own; the plan says "left to a person"',
    },
    {
      name: "two",
      isMadeUp: true,
      why: "it raises 2 issues, and a case shows one",
    },
  ]);
});

test("two cases with one name are refused", () => {
  expect(() => prepareCases([simple("a"), simple("a")])).toThrow(
    'Two cases are called "a"',
  );
});

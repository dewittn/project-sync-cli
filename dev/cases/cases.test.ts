import { expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withScratchDir } from "../scratch-dir.ts";
import { checkCases, parseCases, planCase } from "./cases.ts";

const EXAMPLE = join(import.meta.dir, "example-cases.json");

const VALID = {
  name: "one",
  about: "project",
  projects: [{ title: "Learn chess" }],
  records: [{ id: 1, title: "Chess" }],
  answer: { choice: "ask" },
};

async function runCheck(...args: string[]) {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "check-cases.ts"),
      ...args,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test("the example's decisions are sorted by whether they agree with the answers", async () => {
  const cases = parseCases(await readFile(EXAMPLE, "utf8"));
  expect(checkCases(cases, 0.4)).toEqual([
    {
      name: "renamed while planning",
      outcome: "left to a person",
      answer: "link to 11",
      decision: "left to a person",
    },
    {
      name: "same title in another case",
      outcome: "agrees",
      answer: "link to 21",
      decision: "link to 21",
    },
    {
      name: "next round of a course",
      outcome: "agrees",
      answer: "create",
      decision: "create",
    },
    {
      name: "record that stays in NocoDB only",
      outcome: "contradicts",
      answer: "ignore",
      decision: "create",
    },
  ]);
});

test("the command prints the counts and each contradiction, and another threshold changes them", async () => {
  const usual = await runCheck(EXAMPLE);
  expect(usual).toMatchObject({ exitCode: 1, stderr: "" });
  expect(usual.stdout).toBe(
    `4 cases, similarity threshold 0.4
Decided automatically: 3, of which 2 agree with the answer
Left to a person: 1
Contradictions: 1
- record that stays in NocoDB only: the answer is "ignore", the plan says "create"
`,
  );
  const strict = await runCheck(EXAMPLE, "0.9");
  expect(strict.stdout).toContain(
    '- renamed while planning: the answer is "link to 11", the plan says "create"',
  );
});

test("without contradictions the command ends well", async () => {
  await withScratchDir(async (dir) => {
    const file = join(dir, "cases.json");
    const cases = parseCases(await readFile(EXAMPLE, "utf8")).slice(0, 3);
    await writeFile(file, JSON.stringify(cases));
    const { exitCode, stdout } = await runCheck(file);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Contradictions: 0");
  });
});

test.each([
  [
    "project",
    { records: [{ id: 1, title: "Learn chess", status: "Completed: 2025" }] },
  ],
  ["record", { projects: [{ title: "Learn chess", state: "completed" }] }],
] as const)(
  "a %s that is left alone without an issue contradicts every answer but ignore",
  (about, change) => {
    const one = { ...VALID, records: [{ id: 1, title: "Learn chess" }] };
    const outcomeOf = (choice: string) =>
      checkCases(
        parseCases(
          JSON.stringify([{ ...one, about, ...change, answer: { choice } }]),
        ),
        0.4,
      )[0]!.outcome;
    expect(outcomeOf("create")).toBe("contradicts");
    expect(outcomeOf("ask")).toBe("contradicts");
    expect(outcomeOf("ignore")).toBe("agrees");
  },
);

test("a record that an issue offers as a candidate is left to a person", () => {
  const one = { ...VALID, about: "record" };
  const [result] = checkCases(parseCases(JSON.stringify([one])), 0.4);
  expect(result).toMatchObject({ outcome: "left to a person" });
});

test("merged notes, an unknown area and a completion date reach the plan", () => {
  const issuesOf = (change: object) =>
    planCase(parseCases(JSON.stringify([{ ...VALID, ...change }]))[0]!, 0.4)
      .issues;
  const records = [{ id: 1, title: "Chess", uuid: "Case1", goal: "Win" }];
  expect(
    issuesOf({ projects: [{ title: "Chess", notes: "Play" }], records }),
  ).toMatchObject([{ kind: "notes_merged", merged: "Play\n\nWin" }]);
  expect(
    issuesOf({ projects: [{ title: "Chess", area: "Attic" }], records }),
  ).toMatchObject([{ kind: "invalid_value", value: "Attic" }]);
  expect(
    issuesOf({
      projects: [
        { title: "Chess", state: "completed", completedOn: "2025-02-03" },
      ],
      records,
      about: "record",
    }),
  ).toMatchObject([
    { kind: "project_completed", proposal: { to: "Completed: 2025" } },
  ]);
});

test("a case whose merged notes raise an issue is left to a person", () => {
  const one = {
    ...VALID,
    projects: [{ title: "Chess", notes: "Play" }],
    records: [{ id: 1, title: "Chess", uuid: "Case1", goal: "Win" }],
    answer: { choice: "keep" },
  };
  expect(checkCases(parseCases(JSON.stringify([one])), 0.4)).toMatchObject([
    { outcome: "left to a person" },
  ]);
});

test("a missing file or an unusable threshold is named", async () => {
  await withScratchDir(async (dir) => {
    const missing = await runCheck(join(dir, "none.json"));
    expect(missing).toMatchObject({ exitCode: 2, stdout: "" });
    expect(missing.stderr).toContain("none.json were not checked");
  });
  const threshold = await runCheck(EXAMPLE, "2");
  expect(threshold.exitCode).toBe(2);
  expect(threshold.stderr).toContain("threshold is not a number");
});

test.each([
  [{ name: undefined }, 'lacks its "name"'],
  [{ about: "area" }, 'an "about" that is not'],
  [{ records: undefined }, "lacks its list"],
  [{ projects: [{}] }, "a project without a title"],
  [{ projects: [{ title: "A", state: "lost" }] }, 'whose "state" is not'],
  [{ projects: [{ title: "A", state: "trashed" }] }, "that is not open"],
  [{ records: [{ id: "1", title: "A" }] }, "a number as its id"],
  [{ projects: [] }, "lists none"],
  [{ answer: { choice: "maybe" } }, 'whose "choice" is not'],
  [{ answer: { choice: "link", record: 9 } }, "it does not list"],
  [{ about: "record", answer: { choice: "link", record: 1 } }, "can't be"],
  [{ about: "record", answer: { choice: "keep" } }, "can't be"],
  [{ answer: { choice: "set-status" } }, "can't be"],
  [{ hard: true }, 'a "hard" that is not'],
  [{ projects: [{ title: "A", notes: 5 }] }, "that is not a text"],
  [{ records: [{ id: 1, title: "A", area: ["B"] }] }, "that is not a text"],
  [{ madeUp: "yes" }, 'a "madeUp" that is not'],
])("a case changed by %p is refused by its number", (change, message) => {
  const parse = () => parseCases(JSON.stringify([{ ...VALID, ...change }]));
  expect(parse).toThrow("Case 1");
  expect(parse).toThrow(message);
});

test("a file without cases is refused", () => {
  expect(() => parseCases("[]")).toThrow("no list of cases");
});

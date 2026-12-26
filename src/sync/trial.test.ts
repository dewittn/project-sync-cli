import { beforeAll, expect, test } from "bun:test";
import { generateInput, seededRandom } from "../../dev/planning/generate.ts";
import { readMarks } from "../../dev/review/read-marks.ts";
import { RETURN, typing } from "../../dev/review/scripted-canvas.ts";
import { walkThrough } from "../../dev/review/scripted-review.ts";
import {
  commandWith,
  describeAll,
  fillIn,
  showIssue,
} from "../../dev/sync/agent-session.ts";
import {
  describeWorld,
  openWorldWithEveryChange,
} from "../../dev/sync/every-change.ts";
import { NAMES, openWorldWithEveryIssue } from "../../dev/sync/every-issue.ts";
import { openGeneratedWorld } from "../../dev/sync/generated-world.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import { project, withWorld, World } from "../../dev/sync/test-sync.ts";
import { TRIAL_TABLE } from "../trial.ts";
import { runSync } from "./engine.ts";
import type { Change } from "./result.ts";

const SEEDS = Array.from({ length: 150 }, (_, index) => index + 1);
const WORDS = "Because the two are the same";
const WHOLE = { onlyProject: null, syncsStatus: true };
const REAL_FILES = /^(?!trial\/)/;

type Described = Awaited<ReturnType<typeof describeWorld>>;
let points: string[];
let complete: Described;
let left: ReturnType<typeof about>[];

const about = ({ action, title, new: next }: Change) => ({
  action,
  title,
  fields: Object.keys(next),
});

async function using(
  opened: Promise<World>,
  work: (world: World) => Promise<void>,
): Promise<void> {
  const world = await opened;
  try {
    await work(world);
  } finally {
    await world.nocodb.close();
  }
}

const itemsOf = (world: World) => structuredClone(world.things.items);

beforeAll(async () => {
  await using(openWorldWithEveryChange({ isTrial: true }), async (world) => {
    const kill = new KillSwitch();
    const { leftOut } = await world.sync({ kill });
    points = kill.passed;
    complete = await describeWorld(world);
    left = leftOut.map(about);
  });
});

test("A run would change a project: nothing in Things changes and the report lists what would have changed", async () => {
  await using(openWorldWithEveryChange({ isTrial: true }), async (world) => {
    const before = itemsOf(world);
    const { counts, changes } = await world.sync();
    expect(world.things.writes).toEqual([]);
    expect(itemsOf(world)).toEqual(before);
    expect(changes.every(({ side }) => side === "nocodb")).toBeTrue();
    expect(counts).toMatchObject({ failed: 0, projectsCreated: 0 });
    expect(left).toEqual(
      expect.arrayContaining([
        {
          action: "create",
          title: "Fold paper swans",
          fields: expect.any(Array),
        },
        {
          action: "create",
          title: "Visit seven bridges",
          fields: expect.any(Array),
        },
        { action: "update", title: "Sew a tent", fields: ["notes"] },
        { action: "update", title: "Build a stone wall", fields: ["tags"] },
      ]),
    );
    const report = await world.report();
    expect(report).toContain(
      "## Would have changed in Things, but the trial is on",
    );
    expect(report).toContain('- "Fold paper swans": a new project');
    expect(report).toContain(
      '- "Sew a tent": the note, to "Two poles and a groundsheet."',
    );
    expect(report).toContain('- "Build a stone wall": the tags, from "');
    expect(report).not.toContain("Created in Things");
  });
});

test("a trial raises nothing as a failure or as unclear, week after week, and lists the same again", async () => {
  await using(openWorldWithEveryChange({ isTrial: true }), async (world) => {
    const first = await world.sync();
    for (let week = 0; week < 4; week++) {
      const writes = world.writes();
      const { changes, leftOut, issues } = await world.sync();
      expect(world.writes()).toBe(writes);
      expect(changes).toEqual([]);
      expect(leftOut.map(about)).toEqual(first.leftOut.map(about));
      expect(issues.map(({ key }) => key)).toEqual(
        first.issues.map(({ key }) => key),
      );
    }
    expect(await describeWorld(world)).toEqual(complete);
    const { records } = await world.parts();
    expect(records.journal.openCreations()).toEqual([]);
    expect(records.merges.latest().every((one) => one.isFinished)).toBeTrue();
  });
});

for (const part of [0, 1])
  test.concurrent(
    `a trial that is killed at any point ends like a complete one, part ${part + 1}`,
    async () => {
      expect(points.length).toBeGreaterThan(20);
      for (const [index] of points.entries()) {
        if (index % 2 !== part) continue;
        await using(
          openWorldWithEveryChange({ isTrial: true }),
          async (world) => {
            const where = `${index + 1}: ${await world.killAt(index + 1)}`;
            const { counts, leftOut } = await world.sync();
            const { records } = await world.parts();
            expect({
              where,
              failed: counts.failed,
              left: leftOut.map(about),
              listed: records.latestSession()!.leftOut.length,
              ...(await describeWorld(world)),
            }).toEqual({
              where,
              failed: 0,
              left,
              listed: left.length,
              ...complete,
            });
            const writes = world.writes();
            await world.sync();
            expect({ where, more: world.writes() - writes }).toEqual({
              where,
              more: 0,
            });
          },
        );
      }
    },
    300_000,
  );

test.concurrent(
  "a trial on any projects writes to NocoDB what a real run writes, and nothing to Things",
  async () => {
    for (const seed of SEEDS) {
      const input = generateInput(seededRandom(seed));
      const real = await openGeneratedWorld(input);
      const trial = await openGeneratedWorld(input, { isTrial: true });
      try {
        const before = itemsOf(trial);
        const planned = await trial.plan();
        const done = await trial.sync();
        const wanted = await real.sync();
        expect(itemsOf(trial)).toEqual(before);
        expect({ seed, all: done.leftOut.map(about) }).toEqual({
          seed,
          all: planned.leftOut.map(about),
        });
        expect({ seed, all: done.changes.map(about) }).toEqual({
          seed,
          all: planned.changes.map(about),
        });
        const isOther = ({ side }: Change) => side === "things";
        expect({ seed, all: done.leftOut.map(about) }).toEqual({
          seed,
          all: wanted.changes.filter(isOther).map(about),
        });
        const made = new Set(
          wanted.changes
            .filter((one) => isOther(one) && one.action === "create")
            .map(({ title }) => title),
        );
        const { records } = await describeWorld(trial);
        const expected = (await describeWorld(real)).records.map((row) =>
          made.has(String(row["Things UUID"]))
            ? { ...row, "Things UUID": null }
            : row,
        );
        const sorted = (rows: object[]) =>
          rows.map((row) => JSON.stringify(row)).toSorted();
        expect({ seed, rows: sorted(records) }).toEqual({
          seed,
          rows: sorted(expected),
        });
        const writes = trial.writes();
        const again = await trial.sync();
        expect({ seed, more: trial.writes() - writes }).toEqual({
          seed,
          more: 0,
        });
        expect(again.leftOut.map(about)).toEqual(done.leftOut.map(about));
      } finally {
        await real.nocodb.close();
        await trial.nocodb.close();
      }
    }
  },
  300_000,
);

test("Moving to the real table: the first sync decides as if there had never been a trial", async () => {
  const [trial, fresh] = await Promise.all([
    openWorldWithEveryIssue({ isTrial: true }),
    openWorldWithEveryIssue(),
  ]);
  const real = await World.open({
    records: fresh.nocodb.records,
    after: trial,
  });
  try {
    await trial.syncAsAgent();
    const text = fillIn(
      commandWith(await showIssue(trial, "notes_merged"), "--text"),
      WORDS,
    );
    await trial.resolve(text);
    const link = await showIssue(trial, "unmatched_project");
    expect(link).toMatch(/## Issue t\d+ /);
    await trial.killAfterChoosing(fillIn(commandWith(link, "--link 1"), WORDS));
    for (let week = 0; week < 2; week++) await trial.killAt(9);

    expect(real.nocodb.tableId).toBe(trial.nocodb.tableId);
    expect(
      [...trial.files.keys()].filter((name) => REAL_FILES.test(name)),
    ).toEqual([]);
    const kept = new Map(trial.files);
    fresh.interfere = async () => {};
    const [own, other] = [await real.sync(), await fresh.sync()];
    const comparable = ({
      counts,
      names,
      changes,
      issues,
      finishedChoices,
    }: typeof own) => ({
      counts,
      names,
      changes: changes.map(about),
      issues: issues.map(({ kind, project: one }) => [kind, one?.title]),
      finishedChoices,
    });
    expect(comparable(own)).toEqual(comparable(other));
    expect(own.finishedChoices).toEqual([]);
    expect(await describeWorld(real)).toEqual(await describeWorld(fresh));
    const { records } = await real.parts();
    expect(records.choices.all()).toEqual([]);
    expect(records.ids.wasGiven("t1")).toBeFalse();
    const stale = await real.resolve(["t1", "--ignore"]);
    expect(stale).toContain('There is no open issue "t1".');
    for (const [name, saved] of kept) expect(real.files.get(name)).toBe(saved);
  } finally {
    await Promise.all([trial, fresh, real].map((one) => one.nocodb.close()));
  }
});

test("the owner edits a merged Goal in a trial: it is not merged again, and the note is listed", async () => {
  await using(
    openWorldWithEveryIssue({ isTrial: true, isFailing: false }),
    async (world) => {
      await world.sync();
      const row = (await world.row(NAMES.merged))!;
      await world.patch(row.Id, { Goal: "Edited by hand." });
      const { changes, leftOut } = await world.sync();
      expect(changes).toEqual([]);
      expect(leftOut).toContainEqual(
        expect.objectContaining({
          title: NAMES.merged,
          new: { notes: "Edited by hand." },
        }),
      );
    },
  );
});

test("the table gets another name during a run: nothing is written, and it is a failure that wrote nothing", async () => {
  await using(openWorldWithEveryChange({ isTrial: true }), async (world) => {
    const parts = await world.parts();
    await world.nocodb.rename("Projects");
    const run = await parts.records.startRun(WHOLE);
    const { issues, changes } = await runSync(parts, WHOLE, run);
    expect(world.writes()).toBe(0);
    expect(changes).toEqual([]);
    const failed = issues.filter(({ kind }) => kind === "write_failed");
    expect(failed.length).toBeGreaterThan(0);
    for (const one of failed)
      expect(one).toMatchObject({
        written: "no",
        why: expect.stringContaining(`no longer named "${TRIAL_TABLE}"`),
      });
  });
});

test("the name of the table can't be checked before the first write: nothing is written", async () => {
  await using(openWorldWithEveryChange({ isTrial: true }), async (world) => {
    const parts = await world.parts();
    world.interfere = async (stage, { path }) => {
      if (stage === "before" && path.includes("/meta/"))
        return Response.json({ msg: "down" }, { status: 400 });
    };
    const run = await parts.records.startRun(WHOLE);
    const { issues } = await runSync(parts, WHOLE, run);
    expect(world.writes()).toBe(0);
    const failed = issues.filter(({ kind }) => kind === "write_failed");
    expect(failed.length).toBeGreaterThan(0);
    for (const one of failed)
      expect(one).toMatchObject({
        written: "no",
        why: expect.stringContaining(
          "The name of the table could not be checked.",
        ),
      });
  });
});

test("a choice in a trial says what it did, and what it would have changed in Things", async () => {
  await using(openWorldWithEveryIssue({ isTrial: true }), async (world) => {
    const before = itemsOf(world);
    await world.syncAsAgent();
    const merged = await showIssue(world, "notes_merged");
    expect(merged).toContain("so only the Goal holds the merged text");
    const reply = await world.resolve(
      fillIn(commandWith(merged, "--text"), WORDS),
    );
    expect(reply).toContain(
      `replace the merged text of "${NAMES.merged}" in NocoDB`,
    );
    expect(reply).toContain(
      `Would have changed in Things, but the trial is on: "${NAMES.merged}": the note, to "${WORDS}"`,
    );
    expect(reply).not.toContain("both sides");
    expect((await world.row(NAMES.merged))!.Goal).toBe(WORDS);
    expect(itemsOf(world)).toEqual(before);
    expect(world.things.writes).toEqual([]);
  });
});

test("a link in the review of a trial marks nothing in Things, and the report lists what would have changed there", async () => {
  await using(openWorldWithEveryIssue({ isTrial: true }), async (world) => {
    await world.sync();
    const { canvas } = await walkThrough(world, [
      NAMES.unmatched,
      "Repaint a rowing boat hull",
    ]);
    const question = canvas.frames.find((one) => one.includes("❯ 1  Link to"))!;
    const marks = readMarks(question)!.cells;
    const inThings = Object.values(marks.things).flat();
    expect(inThings.map(({ mark }) => mark)).not.toContain("new");
    expect(inThings.map(({ mark }) => mark)).not.toContain("old");
    expect(marks.nocodb.title!.map(({ mark }) => mark)).toEqual(["old", "new"]);
    expect(question).toContain("In the trial, Things stays as it is.");
    expect(await world.report()).toContain(
      `Would have changed in Things, but the trial is on: "${NAMES.unmatched}": the tags`,
    );
    expect(canvas.last).toContain("Trial: nothing in Things is changed");
    expect(world.things.writes).toEqual([]);
  });
});

test("the review of a trial says that only the Goal holds a merged text", async () => {
  await using(openWorldWithEveryIssue({ isTrial: true }), async (world) => {
    await world.sync();
    const { text } = await walkThrough(world, [
      NAMES.merged,
      "Type a new text",
      typing("Twelve white swans"),
      RETURN,
    ]);
    expect(text).toContain("In the trial, only the Goal holds the result.");
    expect(text).not.toContain("follows with the next sync");
    expect((await world.row(NAMES.merged))!.Goal).toBe("Twelve white swans");
    expect(world.things.writes).toEqual([]);
  });
});

test("the note is given the merged text by hand: no sentence says that another merge follows", async () => {
  await using(
    openWorldWithEveryIssue({ isTrial: true, isFailing: false }),
    async (world) => {
      await world.sync();
      const { Goal } = (await world.row(NAMES.merged))!;
      const item = world.things.items.find(
        ({ attributes }) => attributes.title === NAMES.merged,
      )!;
      item.attributes.notes = Goal;
      const issue = await showIssue(world, "notes_merged");
      expect(issue).toContain("so the text can not be replaced now.");
      expect(issue).not.toContain("next sync");
      const { text } = await walkThrough(world, [NAMES.merged]);
      expect(text).toContain("here you can only accept it.");
      expect(text).not.toContain("next sync");
      const { changes, leftOut } = await world.sync();
      const texts = [...changes, ...leftOut].filter(
        ({ title, new: next }) =>
          title === NAMES.merged && ("notes" in next || "Goal" in next),
      );
      expect(texts).toEqual([]);
    },
  );
});

test("a project with a new record keeps its note and tags in a trial, and the record is not doubled", async () => {
  await withWorld(
    { isTrial: true, projects: [project("Pnew", "Learn the banjo")] },
    async (world) => {
      for (let week = 0; week < 3; week++) await world.sync();
      expect(await world.rows()).toHaveLength(1);
    },
  );
});

const KILLED_CHOICES: [kind: string, option: string][] = [
  ["notes_merged", "--text"],
  ["unmatched_project", "--link 1"],
  ["project_completed", "--set-status"],
];

test.concurrent.each(KILLED_CHOICES)(
  "a choice about %s in a trial that is killed at any point is finished by the next sync",
  async (kind, option) => {
    let expected: object | undefined;
    for (let point = 0; ; point++) {
      let isPast = false;
      await using(openWorldWithEveryIssue({ isTrial: true }), async (world) => {
        const before = itemsOf(world);
        await world.syncAsAgent();
        const reply = await showIssue(world, kind);
        const args = fillIn(commandWith(reply, option), WORDS);
        const kill = new KillSwitch(point || undefined);
        const ended = await Promise.race([
          world.resolve(args, { kill }),
          kill.killed.promise,
        ]);
        isPast = point > 0 && ended !== "killed";
        const wasSaved = world
          .journal()
          .some(({ event }) => event === "chosen");
        if (!wasSaved) await world.resolve(args);
        await world.sync();
        const { leftOut, issues } = await world.sync();
        const { records } = await world.parts();
        const end = {
          ...(await describeAll(world)),
          left: leftOut.map(about),
          issues: issues.map((one) => [one.kind, one.project?.title]),
          choices: records.choices.all().map((one) => one.end?.outcome),
        };
        expected ??= end;
        expect<object>({ point, ...end }).toEqual({ point, ...expected });
        expect(itemsOf(world)).toEqual(before);
      });
      if (isPast) {
        expect(point).toBeGreaterThan(5);
        return;
      }
    }
  },
  300_000,
);

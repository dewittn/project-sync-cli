import { expect, test } from "bun:test";
import {
  addRound,
  complete,
  failOnce,
  expectNothingMore,
  itemOf,
  recordFor,
  round,
  TEMPLATE,
  TITLE,
  withRounds,
} from "../../dev/sync/round-world.ts";
import { RETURN } from "../../dev/review/scripted-canvas.ts";
import { walkThrough } from "../../dev/review/scripted-review.ts";
import { project, withWorld, type World } from "../../dev/sync/test-sync.ts";

const JANUARY = round(1, { completedOn: "2026-01-20", notes: "Sweep." });
const FEBRUARY = round(2, { notes: "Wash the windows." });
const DONE = { Goal: "Sweep.", Status: "Completed: 2026" };

test("A new round has begun, the last round was completed, the Goal was not touched: the record goes to the new round, at On Deck, with its note", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [recordFor(JANUARY, DONE)],
    async (world) => {
      const { issues, counts } = await world.sync();
      expect(issues).toEqual([]);
      expect(counts).toMatchObject({ updated: 1, recordsCreated: 0 });
      expect(await world.rows()).toMatchObject([
        {
          "Things UUID": FEBRUARY.id,
          Status: "On Deck",
          Goal: "Wash the windows.",
        },
      ]);
      expect(itemOf(world, FEBRUARY).attributes).toMatchObject({
        notes: "Wash the windows.",
        tags: ["On Deck"],
      });
      expect(itemOf(world, JANUARY).attributes.notes).toBe("Sweep.");
      await expectNothingMore(world);
    },
  );
});

test("The record has another title than its rounds: it is still their record", async () => {
  const record = recordFor(JANUARY, { ...DONE, "Project Name": "The attic" });
  await withRounds([JANUARY, FEBRUARY], [record], async (world) => {
    expect((await world.sync()).issues).toEqual([]);
    expect(await world.rows()).toMatchObject([
      { "Project Name": TITLE, "Things UUID": FEBRUARY.id },
    ]);
  });
});

test("Two rounds are open: the record goes to the later one, none is made for the earlier one, and the report names it", async () => {
  const open = round(1, { notes: "Sweep." });
  await withRounds(
    [open, FEBRUARY],
    [recordFor(open, { Goal: "Sweep.", Status: "2) Stones" })],
    async (world) => {
      const { issues, report } = await world.sync();
      expect(issues).toEqual([]);
      expect(report.earlierRounds).toMatchObject([
        { project: { id: open.id }, record: { id: 1 } },
      ]);
      expect(await world.rows()).toMatchObject([
        { "Things UUID": FEBRUARY.id, Status: "2) Stones" },
      ]);
      expect(await world.report()).toContain(
        `because a later round has it\n- "${TITLE}": record 1 goes with a later round`,
      );
      await expectNothingMore(world);
    },
  );
});

test("No round is open: the record stays with the latest round, and no project is created in Things for it", async () => {
  const latest = round(2, { completedOn: "2026-02-20" });
  await withRounds(
    [JANUARY, latest],
    [recordFor(latest, DONE)],
    async (world) => {
      const projects = world.things.items.length;
      const { issues } = await world.sync();
      expect(issues).toEqual([]);
      expect(world.things.items).toHaveLength(projects);
      expect(world.writes()).toBe(0);
    },
  );
});

test("Several records have the title: one issue is raised, and none for later rounds once it is settled", async () => {
  await withRounds(
    [FEBRUARY],
    [recordFor(null, { Goal: "Dust." }), recordFor(null, { Goal: "Mop." })],
    async (world) => {
      await world.syncAsAgent();
      const { issues } = await world.plan();
      expect(issues).toMatchObject([{ kind: "ambiguous_match" }]);
      const reply = await world.resolve(["i1"]);
      expect(reply).toContain("the answer holds for its later rounds too");
      await world.resolve([
        "i1",
        "--link",
        "2",
        "--reason",
        "The second one is the card on the board",
      ]);
      complete(world, FEBRUARY, "2026-02-20");
      addRound(world, round(3));
      const { issues: later } = await world.sync();
      expect(later.filter(({ kind }) => kind !== "notes_merged")).toEqual([]);
      const [first, second] = await world.rows();
      expect(first!["Things UUID"]).toBeNull();
      expect(second).toMatchObject({ "Things UUID": round(3).id });
    },
  );
});

test("Two closed records have the title: one question, and nothing is written for the rounds before it is answered", async () => {
  const closed = ["Completed: 2025", "Canceled"].map((Status) =>
    recordFor(null, { Status }),
  );
  for (const latest of [FEBRUARY, round(2, { completedOn: "2026-02-20" })])
    await withRounds([JANUARY, latest], closed, async (world) => {
      const before = await world.rows();
      for (let sync = 0; sync < 2; sync++)
        expect((await world.sync()).issues).toMatchObject([
          { kind: "ambiguous_match", project: { id: latest.id } },
        ]);
      expect(world.writes()).toBe(0);
      expect(await world.rows()).toEqual(before);
    });
});

test("The record is On Hold: it goes to the new round and stays On Hold", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [recordFor(JANUARY, { Goal: "Sweep.", Status: "On Hold" })],
    async (world) => {
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.rows()).toMatchObject([
        { "Things UUID": FEBRUARY.id, Status: "On Hold" },
      ]);
      await expectNothingMore(world);
    },
  );
});

test("The table has no such Status: nothing is changed and an issue names the missing option", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [recordFor(JANUARY, DONE)],
    async (world) => {
      world.newRoundStatus = "Next up";
      const reply = await world.syncAsAgent();
      expect(reply).toContain('has no option "Next up"');
      const { issues } = await world.plan();
      expect(issues).toMatchObject([
        { kind: "invalid_value", property: "status", value: "Next up" },
      ]);
      expect(await world.rows()).toMatchObject([
        { "Things UUID": JANUARY.id, Status: "Completed: 2026" },
      ]);
      await world.nocodb.addOption("Status", "Next up");
      world.things.items.push({
        type: "tag",
        id: "TagNextUp".padEnd(22, "x"),
        attributes: { title: "Next up" },
      });
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.rows()).toMatchObject([
        { "Things UUID": FEBRUARY.id, Status: "Next up" },
      ]);
    },
  );
});

test("The Goal was edited after the round ended: both texts are merged and the merge is shown for review", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [recordFor(JANUARY, { ...DONE, Goal: "Sell the old lamp." })],
    async (world) => {
      const { issues } = await world.sync();
      expect(issues).toMatchObject([
        {
          kind: "notes_merged",
          note: "Wash the windows.",
          goal: "Sell the old lamp.",
        },
      ]);
      const [row] = await world.rows();
      expect(row!.Goal).toBe("Wash the windows.\n\nSell the old lamp.");
    },
  );
});

test("The new round has no note: it is filled from the Goal", async () => {
  await withRounds(
    [JANUARY, round(2)],
    [recordFor(JANUARY, DONE)],
    async (world) => {
      expect((await world.sync()).issues).toEqual([]);
      expect(itemOf(world, round(2)).attributes.notes).toBe("Sweep.");
    },
  );
});

test("The round before is no longer in Things: its text is merged and not replaced", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY, DONE)], async (world) => {
    await world.sync();
    world.things.items.splice(
      world.things.items.findIndex(({ id }) => id === JANUARY.id),
      1,
    );
    addRound(world, FEBRUARY);
    const { issues } = await world.sync();
    expect(issues).toMatchObject([{ kind: "notes_merged" }]);
    expect(await world.rows()).toMatchObject([
      { "Things UUID": FEBRUARY.id, Status: "On Deck" },
    ]);
    expect((await world.rows())[0]!.Goal).toContain("Sweep.");
  });
});

test("Only the note of the last round was edited after the sync: the Goal holds the note of the new round and nothing is merged", async () => {
  await withRounds(
    [round(1, { notes: "Sweep." })],
    [recordFor(round(1), { Goal: "Sweep." })],
    async (world) => {
      await world.sync();
      itemOf(world, JANUARY).attributes.notes = "Sweep.\nHalf is done.";
      complete(world, JANUARY, "2026-01-20");
      addRound(world, FEBRUARY);
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.rows()).toMatchObject([{ Goal: "Wash the windows." }]);
      expect(itemOf(world, JANUARY).attributes.notes).toBe(
        "Sweep.\nHalf is done.",
      );
    },
  );
});

test("The note of the last round was emptied after the sync: the Goal is the last copy, so it is merged", async () => {
  await withRounds(
    [round(1, { notes: "Sweep." })],
    [recordFor(round(1), { Goal: "Sweep." })],
    async (world) => {
      await world.sync();
      itemOf(world, JANUARY).attributes.notes = "";
      addRound(world, FEBRUARY);
      expect((await world.sync()).issues).toMatchObject([
        { kind: "notes_merged" },
      ]);
      expect((await world.rows())[0]!.Goal).toContain("Sweep.");
    },
  );
});

test("A record carries the UUID of the repeating project itself: it is the record of its rounds, and no second one is made", async () => {
  await withRounds(
    [FEBRUARY],
    [recordFor(TEMPLATE, { Goal: "Wash the windows." })],
    async (world) => {
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.rows()).toMatchObject([
        { "Things UUID": FEBRUARY.id, Status: "On Deck" },
      ]);
      await expectNothingMore(world);
    },
  );
});

test("A line with the id of the repeating project itself ignores all its rounds", async () => {
  await withRounds([FEBRUARY], [], async (world) => {
    world.decisions = `## Ignored projects\n- ${TEMPLATE.id} | a reminder\n`;
    await world.sync();
    addRound(world, round(3));
    expect((await world.sync()).issues).toEqual([]);
    expect(world.writes()).toBe(0);
    expect(await world.rows()).toEqual([]);
  });
});

test("A new round begins while the merge of the round before waits for review: that question is gone, and none is raised for the new round", async () => {
  await withRounds(
    [round(1, { notes: "Sweep." })],
    [recordFor(round(1), { Goal: "Sell the old lamp." })],
    async (world) => {
      expect((await world.sync()).issues).toMatchObject([
        { kind: "notes_merged" },
      ]);
      addRound(world, FEBRUARY);
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.syncAsAgent()).toContain("no open issues");
      expect(itemOf(world, JANUARY).attributes.notes).toBe(
        "Sweep.\n\nSell the old lamp.",
      );
    },
  );
});

const IGNORING: [string, (world: World) => Promise<unknown>][] = [
  [
    "the agent",
    (world) =>
      world.resolve(["i1", "--ignore", "--reason", "It is only a reminder"]),
  ],
  [
    "the owner, in a review,",
    (world) => walkThrough(world, [RETURN, "Never sync", "Yes"]),
  ],
  [
    "a line by hand",
    async (world) =>
      (world.decisions = `## Ignored projects\n- ${FEBRUARY.id} | a reminder\n`),
  ],
];

for (const [who, ignore] of IGNORING)
  test(`The next round begins after ${who} ignored one: nothing is created, linked or changed for it, and no issue is raised`, async () => {
    await withRounds(
      [FEBRUARY],
      [recordFor(null, { "Project Name": "Clean the attic stairs" })],
      async (world) => {
        await world.syncAsAgent();
        await ignore(world);
        expect(world.decisions).toContain(FEBRUARY.id);
        await world.sync();
        itemOf(world, FEBRUARY).attributes.trashed = true;
        await world.sync();
        world.things.items.splice(
          world.things.items.findIndex(({ id }) => id === FEBRUARY.id),
          1,
        );
        addRound(world, round(3));
        const before = world.writes();
        const { issues } = await world.sync();
        expect(issues).toEqual([]);
        expect(world.writes()).toBe(before);
        expect(await world.rows()).toHaveLength(1);
        expect(before).toBe(0);
      },
    );
  });

test("The repeating project is gone from Things, or in the Trash: its rounds still share one record", async () => {
  const gone = { projects: [JANUARY, FEBRUARY] };
  const trashed = structuredClone(TEMPLATE);
  trashed.attributes.trashed = true;
  for (const { projects } of [gone, { projects: [trashed, JANUARY, FEBRUARY] }])
    await withWorld(
      { projects, records: [recordFor(JANUARY, DONE)] },
      async (world) => {
        expect((await world.sync()).issues).toEqual([]);
        expect(await world.rows()).toMatchObject([
          { "Things UUID": FEBRUARY.id, Status: "On Deck" },
        ]);
      },
    );
});

test("The same title without a repeating project: it is not a round, and the UUID of the record is not overwritten", async () => {
  const ordinary = structuredClone(FEBRUARY);
  delete ordinary.attributes["repeating-id"];
  await withRounds(
    [JANUARY, ordinary],
    [recordFor(JANUARY, DONE)],
    async (world) => {
      const { issues } = await world.sync();
      expect(issues).toMatchObject([{ kind: "uuid_conflict" }]);
      expect(await world.rows()).toMatchObject([{ "Things UUID": JANUARY.id }]);
    },
  );
});

test("A new round begins while a creation in Things has no clear answer: the round is not taken for the created project", async () => {
  await withRounds(
    [],
    [{ "Project Name": "Seven spoons", Status: "Backlog" }],
    async (world) => {
      world.things.breakOn = ({ items }) =>
        JSON.stringify(items).includes('"create"') ? "no answer" : undefined;
      await world.sync();
      world.things.breakOn = () => undefined;
      const later = round(2);
      const soon = new Date(Date.now() + 1000);
      later.attributes["creation-date"] = `${soon.toISOString().slice(0, 19)}Z`;
      addRound(world, later);
      expect((await world.sync()).issues).toEqual([]);
      const made = world.things.project("Seven spoons")!;
      expect(await world.row("Seven spoons")).toMatchObject({
        "Things UUID": made.id,
      });
      expect(await world.row(TITLE)).toMatchObject({ "Things UUID": later.id });
    },
  );
});

test("In a trial: the record follows the round in the trial table, and nothing changes in Things", async () => {
  await withWorld(
    {
      projects: [TEMPLATE, JANUARY, FEBRUARY],
      records: [recordFor(JANUARY, DONE)],
      isTrial: true,
    },
    async (world) => {
      const before = structuredClone(world.things.items);
      expect((await world.sync()).issues).toEqual([]);
      expect(world.things.items).toEqual(before);
      expect(world.things.writes).toEqual([]);
      expect(await world.rows()).toMatchObject([
        { "Things UUID": FEBRUARY.id, Status: "On Deck" },
      ]);
    },
  );
});

test("Twelve monthly rounds with a weekly sync: no issue, and one record with the right Status, Goal, UUID and tag after every sync", async () => {
  await withRounds([], [], async (world) => {
    for (let month = 1; month <= 12; month++) {
      const notes = `The job of month ${month}.`;
      const item = round(month, { notes });
      const isLate = month % 4 === 0;
      const isSkipped = month % 5 === 0;
      addRound(world, item);
      for (let week = 1; week <= 4; week++) {
        if (week === 3 && !isLate && !isSkipped)
          complete(world, item, `2026-${String(month).padStart(2, "0")}-18`);
        if (week === 3 && isSkipped)
          Object.assign(itemOf(world, item).attributes, {
            canceled: true,
            "completion-date": "2026-06-18T12:00:00Z",
          });
        expect((await world.sync()).issues).toEqual([]);
        const isDone = week >= 3 && !isLate && !isSkipped;
        const [row, ...more] = await world.rows();
        expect(more).toEqual([]);
        const first = month === 1 ? "Potential Projects" : "On Deck";
        expect({ month, week, ...row }).toMatchObject({
          month,
          week,
          Goal: notes,
          "Things UUID": item.id,
          Status: isDone ? "Completed: 2026" : first,
        });
        if (week < 3)
          expect(itemOf(world, item).attributes.tags).toEqual([first]);
      }
    }
  });
});

test("A completed ordinary project holds the record and its note was edited since: a round that is linked gets both texts, not only its own", async () => {
  const ordinary = project("Pordinary", TITLE, { notes: "Sell the lamp." });
  const goal = { Goal: "Sell the lamp.", Status: "2) Stones" };
  await withRounds([ordinary], [recordFor(ordinary, goal)], async (world) => {
    await world.sync();
    itemOf(world, ordinary).attributes.notes = "Sell both lamps.";
    complete(world, ordinary, "2026-01-20");
    addRound(world, FEBRUARY);
    const reply = await world.syncAsAgent();
    const id = "i2";
    expect(reply).toContain("Open issues: 2");
    const asked = await world.resolve([id]);
    expect(asked).toContain("linking it takes the record from another project");
    expect(asked).not.toContain("replaces its Goal");
    await world.resolve([id, "--link", "1", "--reason", "It is the card"]);
    expect(await world.rows()).toMatchObject([
      {
        "Things UUID": FEBRUARY.id,
        Goal: "Wash the windows.\n\nSell the lamp.",
      },
    ]);
  });
});

test("The new round is deleted again: the reviewed merge of the round before isn't asked about, because its record has left it since", async () => {
  await withRounds(
    [round(1, { notes: "Sweep." })],
    [recordFor(round(1), { Goal: "Sell the old lamp." })],
    async (world) => {
      await world.sync();
      complete(world, JANUARY, "2026-01-20");
      addRound(world, FEBRUARY);
      await world.sync();
      itemOf(world, FEBRUARY).attributes.trashed = true;
      expect((await world.sync()).issues).toEqual([]);
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.syncAsAgent()).toContain("no open issues");
    },
  );
});

async function withMergeAndNextRound(work: (world: World) => Promise<void>) {
  const open = round(1, { notes: "Sweep." });
  const record = recordFor(open, { Goal: "Sell the old lamp." });
  await withRounds([open], [record], async (world) => {
    expect((await world.sync()).issues).toMatchObject([
      { kind: "notes_merged" },
    ]);
    complete(world, JANUARY, "2026-01-20");
    addRound(world, FEBRUARY);
    await work(world);
  });
}

test("A dry run, and the record would go to a new round: the merge of the round before isn't listed", async () => {
  await withMergeAndNextRound(async (world) => {
    expect((await world.plan()).issues).toEqual([]);
    expect(world.journal().some((one) => "round" in one && one.round)).toBe(
      false,
    );
  });
});

test("The move to a new round was written without a clear answer: the merge of the round before isn't asked about", async () => {
  await withMergeAndNextRound(async (world) => {
    failOnce(world, 500, "after");
    await world.sync();
    expect(await world.rows()).toMatchObject([{ "Things UUID": FEBRUARY.id }]);
    const { issues } = await world.sync();
    expect(issues.filter(({ kind }) => kind === "notes_merged")).toEqual([]);
  });
});

test("The move to a new round got no clear answer and never landed, and that round is deleted: the merge is still asked about", async () => {
  await withMergeAndNextRound(async (world) => {
    failOnce(world, 500, "before");
    await world.sync();
    expect(await world.rows()).toMatchObject([{ "Things UUID": JANUARY.id }]);
    itemOf(world, FEBRUARY).attributes.trashed = true;
    expect((await world.sync()).issues).toMatchObject([
      { kind: "notes_merged", project: { id: JANUARY.id } },
    ]);
  });
});

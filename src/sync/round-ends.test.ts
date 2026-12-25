import { expect, test } from "bun:test";
import {
  addRound,
  complete,
  expectNothingMore,
  failOnce,
  itemOf,
  recordFor,
  reopen,
  round,
  TITLE,
  withRounds,
} from "../../dev/sync/round-world.ts";

const JANUARY = round(1, { completedOn: "2026-01-20", notes: "Sweep." });
const FEBRUARY = round(2, { notes: "Wash the windows." });
const DONE = { Goal: "Sweep.", Status: "Completed: 2026" };

test("A round is completed: the record is at Completed: 2026 and no issue is raised", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY)], async (world) => {
    expect((await world.sync()).issues).toEqual([]);
    expect(await world.rows()).toMatchObject([
      { Status: "Completed: 2026", "Things UUID": JANUARY.id },
    ]);
    await expectNothingMore(world);
  });
});

test("The card is moved afterwards: later syncs leave it there until a new round begins", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY)], async (world) => {
    await world.sync();
    for (const Status of ["Backlog", "Canceled", "2) Stones"]) {
      await world.patch(1, { Status });
      await expectNothingMore(world);
      expect(await world.rows()).toMatchObject([{ Status }]);
    }
    addRound(world, FEBRUARY);
    await world.sync();
    expect(await world.rows()).toMatchObject([
      { Status: "2) Stones", "Things UUID": FEBRUARY.id },
    ]);
  });
});

test("The owner set the end first and moves the card after a sync: that end is not written again", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY, DONE)], async (world) => {
    await world.sync();
    await world.patch(1, { Status: "Backlog" });
    await expectNothingMore(world);
    expect(await world.rows()).toMatchObject([{ Status: "Backlog" }]);
  });
});

test("On a new Mac, the records of earlier syncs are missing: a moved card is closed at most once more, and the reply says so", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY)], async (world) => {
    await world.sync();
    await world.patch(1, { Status: "Backlog" });
    world.files.clear();
    const reply = await world.syncAsAgent();
    expect(reply).toContain("Nothing on this Mac shows");
    expect(await world.report()).toContain("Nothing on this Mac shows");
    expect(await world.rows()).toMatchObject([{ Status: "Completed: 2026" }]);
    await world.patch(1, { Status: "Backlog" });
    await expectNothingMore(world);
    expect(await world.rows()).toMatchObject([{ Status: "Backlog" }]);
  });
});

test("The year's option is missing: the Status is not changed and an issue says so", async () => {
  const old = round(1, { completedOn: "2031-01-20" });
  await withRounds([old], [recordFor(old)], async (world) => {
    const { issues } = await world.sync();
    expect(issues).toMatchObject([
      { kind: "project_completed", proposal: null },
    ]);
    const reply = await world.syncAsAgent();
    expect(reply).toContain("--defer");
    expect(reply).not.toContain("--ignore");
    expect(await world.rows()).toMatchObject([{ Status: "On Deck" }]);
    await world.nocodb.addOption("Status", "Completed: 2031");
    expect((await world.sync()).issues).toEqual([]);
    expect(await world.rows()).toMatchObject([{ Status: "Completed: 2031" }]);
  });
});

test("A round is canceled: it is reported and the Status is not changed", async () => {
  const canceled = round(1, { canceledOn: "2026-01-20" });
  await withRounds([canceled], [recordFor(canceled)], async (world) => {
    const { issues, report } = await world.sync();
    expect(issues).toEqual([]);
    expect(report.goneProjects).toMatchObject([
      { projectId: canceled.id, state: "canceled" },
    ]);
    expect(await world.rows()).toMatchObject([{ Status: "On Deck" }]);
  });
});

test("The latest round was deleted: the record goes back to the one before, and the line says so", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [recordFor(JANUARY, DONE)],
    async (world) => {
      await world.sync();
      itemOf(world, FEBRUARY).attributes.trashed = true;
      const reply = await world.syncAsAgent();
      expect(reply).toContain(
        `The latest round was deleted, so back to the one before of "${TITLE}": record 1`,
      );
      expect(await world.rows()).toMatchObject([{ "Things UUID": JANUARY.id }]);
      await expectNothingMore(world);
    },
  );
});

test("The new round is deleted while the record is still at the Status it was given: the record is linked to the round before and is at Completed: 2026 again", async () => {
  for (const later of [[FEBRUARY], [FEBRUARY, round(3, { notes: "Mop." })]])
    await withRounds(
      [JANUARY],
      [recordFor(JANUARY, { Goal: "Sweep." })],
      async (world) => {
        await world.sync();
        for (const item of later) {
          addRound(world, item);
          await world.sync();
          expect(await world.rows()).toMatchObject([
            { "Things UUID": item.id, Status: "On Deck" },
          ]);
        }
        for (const item of later) itemOf(world, item).attributes.trashed = true;
        const reply = await world.syncAsAgent();
        expect(reply).toContain(
          `The latest round was deleted, so back to the one before of "${TITLE}": record 1 goes from "On Deck" to "Completed: 2026".`,
        );
        expect(await world.rows()).toMatchObject([
          { "Things UUID": JANUARY.id, Status: "Completed: 2026" },
        ]);
        await expectNothingMore(world);
      },
    );
});

test("The new round is deleted, and is no longer in the Trash either: the record gets its Status back", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY)], async (world) => {
    await world.sync();
    addRound(world, FEBRUARY);
    await world.sync();
    world.things.items.pop();
    await world.sync();
    expect(await world.rows()).toMatchObject([
      { "Things UUID": JANUARY.id, Status: "Completed: 2026" },
    ]);
    await expectNothingMore(world);
  });
});

test("The new round is deleted after the owner moved the card: the record goes back and its Status stays", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY)], async (world) => {
    await world.sync();
    addRound(world, FEBRUARY);
    await world.sync();
    await world.patch(1, { Status: "2) Stones" });
    itemOf(world, FEBRUARY).attributes.trashed = true;
    await world.sync();
    expect(await world.rows()).toMatchObject([
      { "Things UUID": JANUARY.id, Status: "2) Stones" },
    ]);
    await expectNothingMore(world);
  });
});

test("The new round is deleted, and the round before was completed in the meantime: the record gets that end", async () => {
  await withRounds([round(1)], [recordFor(null)], async (world) => {
    await world.sync();
    addRound(world, FEBRUARY);
    await world.sync();
    complete(world, round(1), "2026-02-10");
    itemOf(world, FEBRUARY).attributes.trashed = true;
    await world.sync();
    expect(await world.rows()).toMatchObject([
      { "Things UUID": JANUARY.id, Status: "Completed: 2026" },
    ]);
    await expectNothingMore(world);
  });
});

test("A round is reopened and completed again: the record is at Completed: 2026 again, also on the same day, and a card moved after that stays", async () => {
  for (const again of ["2026-01-25", "2026-01-20"])
    await withRounds([JANUARY], [recordFor(JANUARY)], async (world) => {
      await world.sync();
      reopen(world, JANUARY);
      await world.patch(1, { Status: "2) Stones" });
      await world.sync();
      expect(await world.rows()).toMatchObject([{ Status: "2) Stones" }]);
      complete(world, JANUARY, again);
      itemOf(world, JANUARY).attributes["completion-date"] =
        `${again}T13:00:00Z`;
      const reply = await world.syncAsAgent();
      expect(reply).toContain(
        `Completed round of "${TITLE}": record 1 goes from "2) Stones" to "Completed: 2026".`,
      );
      expect(await world.rows()).toMatchObject([{ Status: "Completed: 2026" }]);
      await world.patch(1, { Status: "Backlog" });
      await expectNothingMore(world);
      expect(await world.rows()).toMatchObject([{ Status: "Backlog" }]);
    });
});

test("The record is On Hold or Canceled when its round is completed: the record is at Completed: 2026", async () => {
  for (const Status of ["On Hold", "Canceled"])
    await withRounds(
      [JANUARY],
      [recordFor(JANUARY, { Status })],
      async (world) => {
        expect((await world.sync()).issues).toEqual([]);
        expect(await world.rows()).toMatchObject([
          { Status: "Completed: 2026" },
        ]);
        await expectNothingMore(world);
      },
    );
});

test("It is not known whether the end was written: a 500 that wrote nothing or did write it, then the owner moves the card. The issue is raised and the record is not changed until someone answers", async () => {
  for (const stage of ["before", "after"] as const)
    await withRounds([round(1)], [recordFor(null)], async (world) => {
      await world.sync();
      complete(world, JANUARY, "2026-01-20");
      failOnce(world, 500, stage);
      const failed = await world.syncAsAgent();
      expect(failed).toContain(
        "NocoDB never confirmed this, so it is not known whether it was done.",
      );
      expect(failed).not.toContain("stopped");
      await world.patch(1, { Status: "Backlog" });
      for (let sync = 0; sync < 2; sync++) {
        const { issues } = await world.sync();
        expect(issues).toMatchObject([
          {
            kind: "project_completed",
            record: { id: 1 },
            proposal: { to: "Completed: 2026" },
          },
        ]);
        expect(await world.rows()).toMatchObject([{ Status: "Backlog" }]);
      }
      const reply = await world.syncAsAgent();
      expect(reply).toContain('The record is at "Backlog" now');
      expect(reply).not.toContain("the answer holds for its later rounds");
      expect(reply).not.toContain("--ignore");
      const id = /resolve (i\d+) --agent --set-status/.exec(reply)![1]!;
      const settled = await world.resolve([
        id,
        "--set-status",
        "--reason",
        "The round is done",
      ]);
      expect(settled).toContain('goes from "Backlog" to "Completed: 2026"');
      await world.patch(1, { Status: "2) Stones" });
      await expectNothingMore(world);
      expect(await world.rows()).toMatchObject([{ Status: "2) Stones" }]);
    });
});

test("It is not known whether the end was written, and the record is where it was: the end is written", async () => {
  await withRounds([round(1)], [recordFor(null)], async (world) => {
    await world.sync();
    complete(world, JANUARY, "2026-01-20");
    failOnce(world, 500, "before");
    await world.sync();
    expect((await world.sync()).issues).toEqual([]);
    expect(await world.rows()).toMatchObject([{ Status: "Completed: 2026" }]);
  });
});

test("A record on the ignore list is not closed when its round is completed", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY)], async (world) => {
    world.decisions = "## Ignored records\n- 1 | leave it\n";
    const { issues } = await world.sync();
    expect(issues).toEqual([]);
    expect(world.writes()).toBe(0);
    expect(await world.rows()).toMatchObject([{ Status: "On Deck" }]);
  });
});

const REPEATED = "Nothing on this Mac shows";

test("A round is completed twice between two replies: both ends are in the report", async () => {
  await withRounds([FEBRUARY], [recordFor(FEBRUARY)], async (world) => {
    await world.sync();
    for (const day of ["2026-02-10", "2026-02-20"]) {
      complete(world, FEBRUARY, day);
      await world.sync();
      reopen(world, FEBRUARY);
      await world.patch(1, { Status: "On Deck" });
      await world.sync();
    }
    const lines = (await world.report())
      .split("\n")
      .filter((line) => line.includes("Completed round of"));
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).not.toContain(REPEATED);
  });
});

test("A record is made again for the new round, and that round is deleted: the new record keeps its own Status", async () => {
  const open = round(1, { notes: "Sweep." });
  await withRounds(
    [open],
    [recordFor(open, { Status: "Completed: 2026", Goal: "Sweep." })],
    async (world) => {
      await world.sync();
      addRound(world, FEBRUARY);
      await world.sync();
      await world.remove(1);
      const Goal = "Wash the windows.";
      await world.insert(recordFor(FEBRUARY, { Goal }));
      await world.sync();
      itemOf(world, FEBRUARY).attributes.trashed = true;
      await world.sync();
      expect(await world.rows()).toMatchObject([
        { "Things UUID": open.id, Status: "On Deck" },
      ]);
    },
  );
});

test("An ordinary week: the card moves twice with a sync in between, then the round is completed. The line about the end has no notice about a repeat", async () => {
  await withRounds([JANUARY], [recordFor(JANUARY, DONE)], async (world) => {
    await world.sync();
    addRound(world, FEBRUARY);
    await world.sync();
    await world.patch(1, { Status: "1) Boulders" });
    await world.sync();
    await world.patch(1, { Status: "2) Stones" });
    complete(world, FEBRUARY, "2026-02-20");
    const reply = await world.syncAsAgent();
    expect(reply).toContain('from "2) Stones" to "Completed: 2026".');
    expect(reply).not.toContain(REPEATED);
    expect(await world.report()).not.toContain(REPEATED);
  });
});

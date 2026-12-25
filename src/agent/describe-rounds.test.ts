import { expect, test } from "bun:test";
import {
  complete,
  recordFor,
  round,
  withRounds,
} from "../../dev/sync/round-world.ts";
import {
  renderDryRun,
  renderLastRun,
  renderSync,
} from "../commands/render-sync.ts";

const JANUARY = round(1, { completedOn: "2026-01-20", notes: "Sweep." });
const FEBRUARY = round(2, { notes: "Wash the windows." });
const CLOSED = recordFor(JANUARY, {
  Goal: "Sweep.",
  Status: "Completed: 2026",
});
const NONE = { issues: [], deferred: [] };
const BEGUN =
  'New round of "Clean the attic": record 1 goes from "Completed: 2026" to "On Deck". Its Goal is the note of this round.';
const DONE =
  'Completed round of "Clean the attic": record 1 goes from "On Deck" to "Completed: 2026".';

test("A new and a completed round: the dry run, the summary, the agent's reply, the report and status say the same", async () => {
  await withRounds([JANUARY, FEBRUARY], [CLOSED], async (world) => {
    expect(renderDryRun(await world.plan())).toContain(
      `\nRounds of repeating projects: 1\n  ${BEGUN}`,
    );
    expect(await world.syncAsAgent()).toContain(`\n- ${BEGUN}\n`);
    complete(world, FEBRUARY, "2026-02-20");
    const result = await world.sync();
    expect(renderSync(result, NONE)).toBe(
      `Sync finished. Projects: 1 updated\nRounds of repeating projects: 1\n  ${DONE}\nNothing is waiting for you.`,
    );
    const report = await world.report();
    expect(report).toContain(BEGUN);
    expect(report).toContain(DONE);
    const { records } = await world.parts();
    expect(renderLastRun(records.lastRun()).join("\n")).toContain(DONE);
  });
});

test("Nothing happened to a round: nothing is said about rounds", async () => {
  await withRounds([FEBRUARY], [], async (world) => {
    await world.sync();
    const result = await world.sync();
    expect(renderSync(result, NONE, true)).not.toContain("ound");
    expect(renderDryRun(await world.plan())).not.toContain("ound");
  });
});

test("Killed between the write and its result: the report says that it was not confirmed", async () => {
  await withRounds([JANUARY, FEBRUARY], [CLOSED], async (world) => {
    for (let point = 1; ; point++)
      if ((await world.killAt(point)).startsWith("after a write to NocoDB"))
        break;
    expect(await world.report()).toContain(
      `${BEGUN} NocoDB never confirmed this, so it is not known whether it was done.`,
    );
  });
});

test("Two open rounds: the dry run and --verbose name the one without a record", async () => {
  const open = round(1, { notes: "Sweep." });
  await withRounds([open, FEBRUARY], [recordFor(open)], async (world) => {
    const line =
      'Open rounds without a record, because a later round has it: 1\n  "Clean the attic": record 1';
    expect(renderDryRun(await world.plan())).toContain(line);
    expect(renderSync(await world.sync(), NONE, true)).toContain(line);
  });
});

const EFFECTS: [
  string,
  Parameters<typeof withRounds>[0],
  object[],
  string[],
][] = [
  [
    "a completed round and a record On Hold",
    [JANUARY],
    [recordFor(null, { Status: "On Hold" }), recordFor(null)],
    ['sets its Status to "Completed: 2026", because the round is completed'],
  ],
  [
    "an open round and a record On Hold with the old Goal",
    [JANUARY, FEBRUARY],
    [
      recordFor(JANUARY, { Status: "On Hold", Goal: "Sweep." }),
      recordFor(JANUARY),
    ],
    ["replaces its Goal with the note of this round"],
  ],
  [
    "an open round and a completed record with the old Goal",
    [JANUARY, FEBRUARY],
    [CLOSED, recordFor(JANUARY)],
    [
      'sets its Status to "On Deck", because a new round has begun',
      "replaces its Goal with the note of this round",
    ],
  ],
  [
    "an open round and a record On Hold with a Goal of its own",
    [FEBRUARY],
    [recordFor(null, { Status: "On Hold", Goal: "Mop." }), recordFor(null)],
    ["changes only its UUID, because the record is closed"],
  ],
];

for (const [name, rounds, records, effects] of EFFECTS)
  test(`The question tells what a link really changes: ${name}`, async () => {
    await withRounds(rounds, records, async (world) => {
      await world.syncAsAgent();
      const asked = await world.resolve(["i1"]);
      const line = asked.split("\n").find((one) => one.startsWith("- 1 "))!;
      for (const effect of effects) expect(line).toContain(effect);
      const isOnlyLinked = effects[0]!.startsWith("changes only");
      expect(line.includes("changes only its UUID")).toBe(isOnlyLinked);
      const [before] = await world.rows();
      await world.resolve(["i1", "--link", "1", "--reason", "It is the card"]);
      const [after] = await world.rows();
      expect({
        isStatusChanged: after!.Status !== before!.Status,
        isGoalChanged: after!.Goal !== before!.Goal,
      }).toEqual({
        isStatusChanged: line.includes("sets its Status"),
        isGoalChanged: line.includes("replaces its Goal"),
      });
    });
  });

test("What a link would change is different by now: nothing is changed and the question is shown again", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [CLOSED, recordFor(JANUARY)],
    async (world) => {
      await world.syncAsAgent();
      await world.resolve(["i1"]);
      world.newRoundStatus = "Backlog";
      const link = ["i1", "--link", "1", "--reason", "It is the card"];
      const reply = await world.resolve(link);
      expect(reply).toStartWith("Nothing was changed.");
      expect(reply).toContain('sets its Status to "Backlog"');
      expect(await world.rows()).toMatchObject([
        { Status: "Completed: 2026" },
        {},
      ]);
    },
  );
});

test("The question says that the option for new rounds is missing", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [CLOSED, recordFor(JANUARY)],
    async (world) => {
      world.newRoundStatus = "Next up";
      await world.syncAsAgent();
      expect(await world.resolve(["i1"])).toContain(
        'linking it works only after someone adds the Status "Next up" in NocoDB',
      );
    },
  );
});

import { expect, test } from "bun:test";
import {
  complete,
  failOnce,
  itemOf,
  recordFor,
  round,
  withRounds,
} from "../../dev/sync/round-world.ts";
import {
  ESCAPE,
  QUIT,
  RETURN,
  ScriptedCanvas,
} from "../../dev/review/scripted-canvas.ts";
import { walkThrough } from "../../dev/review/scripted-review.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import { WORDS } from "./wording.ts";

const JANUARY = round(1, { completedOn: "2026-01-20", notes: "Sweep." });
const FEBRUARY = round(2, { notes: "Wash the windows." });
const CLOSED = recordFor(JANUARY, {
  Goal: "Sweep.",
  Status: "Completed: 2026",
});
const LATER = "so your answer also holds for its later rounds.";

const linesOf = (canvas: ScriptedCanvas, word: string) =>
  canvas.last.split("\n").filter((line) => line.includes(word));

async function firstQuestion(
  world: World,
  look: (canvas: ScriptedCanvas) => void,
): Promise<void> {
  const canvas: ScriptedCanvas = new ScriptedCanvas([
    RETURN,
    () => look(canvas),
    QUIT,
  ]);
  await walkThrough(world, [], { canvas });
}

test("A link to a new round: the screen marks the Status and the Goal it replaces, says that the answer holds for later rounds, and the summary names both", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [CLOSED, recordFor(JANUARY)],
    async (world) => {
      await world.sync();
      await firstQuestion(world, (canvas) => {
        expect(canvas.last).toContain(LATER);
        expect(canvas.pointed).toContain("record 1");
        expect(linesOf(canvas, "- Completed: 2026")).toHaveLength(1);
        expect(linesOf(canvas, "+ On Deck")).not.toEqual([]);
        expect(linesOf(canvas, "- Sweep.")).toHaveLength(1);
        expect(linesOf(canvas, "+ Wash the windows.")).toHaveLength(1);
        expect(canvas.last).not.toContain("only the link is written");
      });
      const { summary } = await walkThrough(world, [
        RETURN,
        "record 1",
        "Yes",
        QUIT,
      ]);
      expect(summary).toContain(
        "✓ Clean the attic: linked to record 1, Status is “On Deck”, with the note of this round as its Goal",
      );
      expect(await world.rows()).toMatchObject([
        { "Things UUID": FEBRUARY.id, Status: "On Deck" },
        {},
      ]);
    },
  );
});

test("A record On Hold whose Goal is replaced: nothing says that only the link is written", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [
      recordFor(JANUARY, { Status: "On Hold", Goal: "Sweep." }),
      recordFor(JANUARY),
    ],
    async (world) => {
      await world.sync();
      await firstQuestion(world, (canvas) => {
        expect(linesOf(canvas, "+ Wash the windows.")).toHaveLength(1);
        expect(canvas.last).not.toContain("only the link is written");
      });
    },
  );
});

test("A record On Hold with a Goal of its own: only the link is written, and the screen says so", async () => {
  await withRounds(
    [FEBRUARY],
    [recordFor(null, { Status: "On Hold", Goal: "Mop." }), recordFor(null)],
    async (world) => {
      await world.sync();
      await firstQuestion(world, (canvas) =>
        expect(canvas.last).toContain("only the link is written"),
      );
    },
  );
});

test("A completed round: a link marks its end, and the summary names the Status", async () => {
  await withRounds(
    [JANUARY],
    [recordFor(null), recordFor(null)],
    async (world) => {
      await world.sync();
      await firstQuestion(world, (canvas) =>
        expect(linesOf(canvas, "+ Completed: 2026")).toHaveLength(1),
      );
      const { summary } = await walkThrough(world, [
        RETURN,
        "record 1",
        "Yes",
        QUIT,
      ]);
      expect(summary).toContain(
        "linked to record 1, Status is “Completed: 2026”",
      );
    },
  );
});

for (const [name, item] of [
  ["an open round", FEBRUARY],
  ["the end of a round", round(1, { completedOn: "2031-01-20" })],
] as const)
  test(`Never syncing ${name}: the choice says that its later rounds are left out too`, async () => {
    const records = [
      item === FEBRUARY
        ? recordFor(null, { "Project Name": "Clean the attic stairs" })
        : recordFor(item),
    ];
    await withRounds([item], records, async (world) => {
      await world.sync();
      const { text } = await walkThrough(world, [
        RETURN,
        "Never sync this repeating project",
        "Yes",
      ]);
      expect(text).toContain("Its later rounds are not synced either.");
      expect(world.decisions).toContain(item.id);
    });
  });

test("The option for new rounds is missing: the question names it, and an owner who adds it gets the whole new round in one write", async () => {
  await withRounds([JANUARY, FEBRUARY], [CLOSED], async (world) => {
    world.newRoundStatus = "Next up";
    await world.sync();
    const { text, summary } = await walkThrough(world, [
      RETURN,
      () => world.nocodb.addOption("Status", "Next up"),
      "It is corrected",
      QUIT,
    ]);
    expect(text).toContain("Status “Next up”");
    expect(text).toContain(
      "A new round has begun, and NocoDB has no Status “Next up”.",
    );
    const patches = world.nocodb.seen.filter(
      ({ method }) => method === "PATCH",
    );
    expect(patches).toHaveLength(1);
    expect(summary).toContain("now: “Next up”");
    expect(summary).toContain("now: “Wash the windows.”");
    expect(await world.rows()).toMatchObject([
      {
        "Things UUID": FEBRUARY.id,
        Status: "Next up",
        Goal: "Wash the windows.",
      },
    ]);
  });
});

async function withUncertainEnd(work: (world: World) => Promise<void>) {
  await withRounds([FEBRUARY], [recordFor(FEBRUARY)], async (world) => {
    await world.sync();
    complete(world, FEBRUARY, "2026-02-20");
    failOnce(world, 500, "before");
    await world.sync();
    await world.patch(1, { Status: "2) Stones" });
    await world.sync();
    await work(world);
  });
}

test("An end that was never confirmed: the question says what is not known, and a card that is moved back afterwards stays", async () => {
  await withUncertainEnd(async (world) => {
    await firstQuestion(world, (canvas) => {
      expect(canvas.last.replace(/\s+/g, " ")).toContain(WORDS.movedCard);
      expect(canvas.last).toContain("never confirmed");
      expect(linesOf(canvas, "- 2) Stones")).toHaveLength(1);
      expect(linesOf(canvas, "+ Completed: 2026")).toHaveLength(1);
    });
    const { summary } = await walkThrough(world, [RETURN, "Set the Status"]);
    expect(summary).toContain("Status is “Completed: 2026”");
    await world.patch(1, { Status: "2) Stones" });
    expect((await world.sync()).issues).toEqual([]);
    expect(await world.rows()).toMatchObject([{ Status: "2) Stones" }]);
  });
});

test("The question about an end is only left for now: it comes back", async () => {
  await withUncertainEnd(async (world) => {
    await walkThrough(world, [RETURN, "Leave it for now"]);
    const { text } = await walkThrough(world, [RETURN, ESCAPE, QUIT]);
    expect(text).toContain("Clean the attic");
  });
});

test("Things that a link changed without a mark are named at once and in the summary", async () => {
  await withRounds(
    [JANUARY, FEBRUARY],
    [CLOSED, recordFor(JANUARY)],
    async (world) => {
      await world.sync();
      const { text, summary } = await walkThrough(
        world,
        [
          RETURN,
          () =>
            (itemOf(world, FEBRUARY).attributes.notes = "Wash the windows."),
          "record 1",
          "Yes",
          QUIT,
        ],
        { size: { columns: 80, rows: 12 } },
      );
      for (const said of [text, summary]) {
        expect(said).toContain("before: “Completed: 2026”");
        expect(said).toContain("now: “On Deck”");
      }
    },
  );
});

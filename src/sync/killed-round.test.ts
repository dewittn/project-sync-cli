import { expect, test } from "bun:test";
import { correctAll } from "../../dev/review/any-questions.ts";
import { RETURN } from "../../dev/review/scripted-canvas.ts";
import {
  walkThrough,
  walkUntilKilled,
} from "../../dev/review/scripted-review.ts";
import { describeAll } from "../../dev/sync/agent-session.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import {
  addRound,
  complete,
  itemOf,
  openWorldWithRounds,
  recordFor,
  reopen,
  round,
  withRounds,
} from "../../dev/sync/round-world.ts";
import type { World } from "../../dev/sync/test-sync.ts";

const PARTS = 4;
const CLOSED = { Status: "Completed: 2026", Goal: "Dust." };

async function withNewWorld(
  work: (world: World) => Promise<void>,
): Promise<void> {
  const world = await openWorldWithRounds();
  try {
    await work(world);
  } finally {
    await world.nocodb.close();
  }
}

const describe = async (world: World) => ({
  ...(await describeAll(world)),
  ids: (await world.rows()).map((row) => row["Things UUID"] || null),
});

for (let part = 0; part < PARTS; part++)
  test.concurrent(
    `Rounds, killed before and after every write and every line, part ${part + 1}: the next run ends like a complete one, and later the owner's Status stays`,
    async () => {
      const kill = new KillSwitch();
      let complete: Awaited<ReturnType<typeof describe>>;
      await withNewWorld(async (world) => {
        const { issues } = await world.sync({ kill });
        expect(issues.map(({ kind }) => kind)).toEqual(["notes_merged"]);
        complete = await describe(world);
      });
      for (let point = 1; point <= kill.passed.length; point++) {
        if (point % PARTS !== part) continue;
        await withNewWorld(async (world) => {
          const where = `${point}: ${await world.killAt(point)}`;
          const { issues } = await world.sync();
          expect({ where, kinds: issues.map(({ kind }) => kind) }).toEqual({
            where,
            kinds: ["notes_merged"],
          });
          expect({ where, ...(await describe(world)) }).toEqual({
            where,
            ...complete,
          });
          const before = world.writes();
          await world.sync();
          expect({ where, more: world.writes() - before }).toEqual({
            where,
            more: 0,
          });
          await world.patch(2, { Status: "Backlog" });
          await world.sync();
          const moved = (await world.rows()).find(({ Id }) => Id === 2);
          expect({ where, status: moved!.Status }).toEqual({
            where,
            status: "Backlog",
          });
        });
      }
    },
    300_000,
  );

test("Killed around the write of an end, then the owner moves the card: the next sync does not close it, and asks unless it knows", async () => {
  const kill = new KillSwitch();
  await withNewWorld(async (world) => void (await world.sync({ kill })));
  let tried = 0;
  for (let point = 1; point <= kill.passed.length; point++)
    await withNewWorld(async (world) => {
      const where = `${point}: ${await world.killAt(point)}`;
      const record = (await world.rows()).find(({ Id }) => Id === 2)!;
      const journal = world.journal();
      const sent = journal.find(
        (one) =>
          one.event === "change" && one.recordId === record.Id && one.round,
      );
      if (sent?.event !== "change") return;
      tried++;
      const isConfirmed = journal.some(
        (one) => one.event === "result" && one.changeId === sent.id,
      );
      await world.patch(2, { Status: "Backlog" });
      const { issues } = await world.sync();
      expect({
        where,
        isAsked: issues.some(({ kind }) => kind === "project_completed"),
      }).toEqual({ where, isAsked: !isConfirmed });
      const { Status } = (await world.rows()).find(({ Id }) => Id === 2)!;
      expect({ where, Status }).toEqual({ where, Status: "Backlog" });
    });
  expect(tried).toBeGreaterThan(3);
}, 300_000);

const CHOICES: [string, object[], string[]][] = [
  [
    "a link that reopens a record",
    [recordFor(null, { Status: "Canceled", Goal: "Dust." }), recordFor(null)],
    ["--link", "1"],
  ],
  [
    "a link that clears the other record of its rounds",
    [recordFor(round(1), CLOSED), recordFor(round(2), { Goal: "Mop." })],
    ["--link", "1"],
  ],
];

for (const [name, records, option] of CHOICES)
  test(`Killed at any point: ${name}, then a sync, ends where the complete choice ends`, async () => {
    const args = ["i1", ...option, "--reason", "It is the card on the board"];
    const inWorld = (work: (world: World) => Promise<void>) =>
      withRounds(
        [round(1, { completedOn: "2026-01-20" }), round(2, { notes: "Wash." })],
        records,
        async (world) => {
          await world.syncAsAgent();
          await world.resolve(["i1"]);
          await work(world);
        },
      );
    const kill = new KillSwitch();
    let complete: Awaited<ReturnType<typeof describe>>;
    await inWorld(async (world) => {
      expect(await world.resolve(args, { kill })).toContain("New round of");
      await world.sync();
      complete = await describe(world);
      expect(complete.ids).toEqual([round(2).id, null]);
      expect((await world.rows())[0]).toMatchObject({ Status: "On Deck" });
    });
    for (let point = 1; point <= kill.passed.length; point++)
      await inWorld(async (world) => {
        const killer = new KillSwitch(point);
        await Promise.race([
          world.resolve(args, { kill: killer }),
          killer.killed.promise,
        ]);
        await world.syncAsAgent();
        if (!world.journal().some(({ event }) => event === "chosen"))
          await world.resolve(args);
        await world.syncAsAgent();
        const where = `${point}: ${kill.passed[point - 1]}`;
        const ends = world
          .journal()
          .flatMap((one) => (one.event === "choice ended" ? one.outcome : []));
        expect({ where, ends }).toEqual({ where, ends: ["done"] });
        expect({ where, ...(await describe(world)) }).toEqual({
          where,
          ...complete,
        });
      });
  }, 300_000);

const CHANGES: [string, (world: World) => void, string][] = [
  [
    "the latest round was deleted and the Status is given back",
    (world) => void (itemOf(world, round(2)).attributes.trashed = true),
    "Completed: 2026",
  ],
  [
    "a round was reopened and completed again",
    (world) => complete(world, round(2), "2026-02-25"),
    "Completed: 2026",
  ],
];

for (const [name, change, status] of CHANGES)
  test(`Killed at any point: ${name}, and the next sync ends like a complete one`, async () => {
    const inWorld = (work: (world: World) => Promise<void>) =>
      withRounds([round(1)], [recordFor(null)], async (world) => {
        await world.sync();
        complete(world, round(1), "2026-01-20");
        await world.sync();
        addRound(world, round(2));
        await world.sync();
        if (name.startsWith("a round")) {
          complete(world, round(2), "2026-02-20");
          await world.sync();
          reopen(world, round(2));
          await world.patch(1, { Status: "Backlog" });
          await world.sync();
        }
        change(world);
        await work(world);
      });
    const kill = new KillSwitch();
    await inWorld(async (world) => {
      await world.sync({ kill });
      expect(await world.rows()).toMatchObject([{ Status: status }]);
    });
    for (let point = 1; point <= kill.passed.length; point++)
      await inWorld(async (world) => {
        const where = `${point}: ${await world.killAt(point)}`;
        const { issues } = await world.sync();
        const [row] = await world.rows();
        expect({ where, issues, status: row!.Status }).toEqual({
          where,
          issues: [],
          status,
        });
        const before = world.writes();
        await world.patch(1, { Status: "2) Stones" });
        await world.sync();
        const [moved] = await world.rows();
        expect({ where, status: moved!.Status }).toEqual({
          where,
          status: "2) Stones",
        });
        expect(world.writes() - before).toBeLessThan(2);
      });
  }, 300_000);

test("The latest round was deleted, and the sync that goes back is killed at any point: a shortened note ends like in a complete sync", async () => {
  const LONG = "Sweep.\nSell the lamp.";
  const inWorld = (work: (world: World) => Promise<void>) =>
    withRounds(
      [round(1, { notes: LONG })],
      [recordFor(null)],
      async (world) => {
        await world.sync();
        addRound(world, round(2));
        await world.sync();
        itemOf(world, round(1)).attributes.notes = "Sweep.";
        itemOf(world, round(2)).attributes.trashed = true;
        await work(world);
      },
    );
  const kill = new KillSwitch();
  let complete: Awaited<ReturnType<typeof describe>>;
  await inWorld(async (world) => {
    await world.sync({ kill });
    complete = await describe(world);
    expect(complete.ids).toEqual([round(1).id]);
  });
  for (let point = 1; point <= kill.passed.length; point++)
    await inWorld(async (world) => {
      const where = `${point}: ${await world.killAt(point)}`;
      await world.sync();
      expect({ where, ...(await describe(world)) }).toEqual({
        where,
        ...complete,
      });
    });
}, 300_000);

test("The option for new rounds was added during a review, and that answer is killed at any point: the record ends with the whole new round", async () => {
  const inWorld = (work: (world: World) => Promise<void>) =>
    withRounds(
      [round(1, { completedOn: "2026-01-20", notes: "Dust." }), round(2)],
      [recordFor(round(1), CLOSED)],
      async (world) => {
        world.newRoundStatus = "Next up";
        await world.sync();
        await work(world);
      },
    );
  const script = (world: World) => [
    RETURN,
    () => correctAll(world),
    "It is corrected",
  ];
  const kill = new KillSwitch();
  await inWorld(async (world) => {
    await walkThrough(world, script(world), { kill });
  });
  let answers = 0;
  for (let point = 1; point <= kill.passed.length; point++)
    await inWorld(async (world) => {
      const where = await walkUntilKilled(world, script(world), point);
      if (world.journal().some(({ event }) => event === "chosen")) answers++;
      await correctAll(world);
      await world.sync();
      const { issues } = await world.sync();
      const [row] = await world.rows();
      expect({
        where,
        issues,
        id: row!["Things UUID"],
        status: row!.Status,
      }).toEqual({ where, issues: [], id: round(2).id, status: "Next up" });
    });
  expect(answers).toBeGreaterThan(2);
}, 300_000);

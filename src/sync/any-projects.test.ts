import { expect, test } from "bun:test";
import { generateInput, seededRandom } from "../../dev/planning/generate.ts";
import { describeWorld } from "../../dev/sync/every-change.ts";
import { openGeneratedWorld } from "../../dev/sync/generated-world.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import { undoFromJournal } from "../../dev/sync/undo.ts";
import type { Change } from "./result.ts";

const SEEDS = Array.from({ length: 150 }, (_, index) => index + 1);

async function forEachWorld(
  work: (world: World, seed: number) => Promise<void>,
): Promise<void> {
  for (const seed of SEEDS) {
    const world = await openWorld(seed);
    try {
      await work(world, seed);
    } finally {
      await world.nocodb.close();
    }
  }
}

function openWorld(seed: number): Promise<World> {
  return openGeneratedWorld(generateInput(seededRandom(seed)));
}

function withoutNewIds(changes: Change[]): object[] {
  const created = new Set(
    changes
      .filter(({ side, action }) => side === "things" && action === "create")
      .map(({ recordId }) => recordId),
  );
  return changes.map(
    ({ side, action, title, recordId, old, new: next, why }) =>
      side === "nocodb" && created.has(recordId)
        ? { side, action, title, recordId, old, fields: Object.keys(next), why }
        : { side, action, title, old, next, why },
  );
}

test.concurrent(
  "A real run follows: it does exactly what the dry run listed, and the run after it writes nothing",
  async () => {
    await forEachWorld(async (world, seed) => {
      const before = await describeWorld(world);
      const planned = await world.plan();
      expect(world.writes()).toBe(0);
      expect(await describeWorld(world)).toEqual(before);

      const real = await world.sync();
      expect({ seed, failed: real.counts.failed }).toEqual({ seed, failed: 0 });
      expect({ seed, changes: withoutNewIds(real.changes) }).toEqual({
        seed,
        changes: withoutNewIds(planned.changes),
      });
      expect(real.counts).toEqual(planned.counts);

      const writes = world.writes();
      const again = await world.sync();
      expect({ seed, more: world.writes() - writes }).toEqual({
        seed,
        more: 0,
      });
      expect(again.changes).toEqual([]);
    });
  },
  300_000,
);

test.concurrent(
  "Enough for an undo command later: the journal alone puts every old value back",
  async () => {
    await forEachWorld(async (world, seed) => {
      const before = await describeWorld(world);
      await world.sync();
      const created = await undoFromJournal(world);
      const after = await describeWorld(world);
      expect({ seed, records: after.records }).toEqual({
        seed,
        records: expect.arrayContaining(before.records),
      });
      expect({ seed, projects: after.projects }).toEqual({
        seed,
        projects: expect.arrayContaining(before.projects),
      });
      const more =
        after.records.length +
        after.projects.length -
        before.records.length -
        before.projects.length;
      expect({ seed, created: created.length }).toEqual({
        seed,
        created: more,
      });
    });
  },
  300_000,
);

test.concurrent(
  "A run is killed: at any point, for any projects, the next run ends like one complete run",
  async () => {
    await forEachWorld(async (world, seed) => {
      const complete = await openWorld(seed);
      const counting = new KillSwitch();
      await complete.sync({ kill: counting });
      const expected = await describeWorld(complete);
      await complete.nocodb.close();

      const random = seededRandom(seed);
      const point = 1 + Math.floor(random() * counting.passed.length);
      await world.killAt(point);
      await world.sync();
      expect({ seed, point, ...(await describeWorld(world)) }).toEqual({
        seed,
        point,
        ...expected,
      });
    });
  },
  300_000,
);

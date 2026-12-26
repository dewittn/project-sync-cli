import { expect, test } from "bun:test";
import { seededRandom } from "../../dev/planning/generate.ts";
import { generateRounds } from "../../dev/planning/generate-rounds.ts";
import { describeWorld } from "../../dev/sync/every-change.ts";
import { openGeneratedWorld } from "../../dev/sync/generated-world.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import type { World } from "../../dev/sync/test-sync.ts";

const SEEDS = Array.from({ length: 200 }, (_, index) => index + 1);

const openWorld = (seed: number): Promise<World> =>
  openGeneratedWorld(generateRounds(seededRandom(seed)));

test("A sync of any rounds does what its dry run listed, and the sync after it writes nothing and raises the same issues", async () => {
  for (const seed of SEEDS) {
    const world = await openWorld(seed);
    const planned = await world.plan();
    expect({ seed, writes: world.writes() }).toEqual({ seed, writes: 0 });
    const real = await world.sync();
    const told = ({ changes }: typeof real) =>
      changes.map(({ side, title, old, round }) => ({
        side,
        title,
        old,
        round,
      }));
    expect({ seed, changes: told(real) }).toEqual({
      seed,
      changes: told(planned),
    });
    const writes = world.writes();
    const again = await world.sync();
    expect({ seed, more: world.writes() - writes }).toEqual({ seed, more: 0 });
    expect({ seed, changes: again.changes }).toEqual({ seed, changes: [] });
    await world.nocodb.close();
  }
}, 300_000);

test("A sync of any rounds is killed twice, at any points: the next one ends like one complete sync", async () => {
  for (const seed of SEEDS) {
    const complete = await openWorld(seed);
    const counting = new KillSwitch();
    await complete.sync({ kill: counting });
    const expected = await describeWorld(complete);
    await complete.nocodb.close();

    const world = await openWorld(seed);
    const random = seededRandom(seed);
    const points: number[] = [];
    for (let time = 0; time < 2; time++) {
      const kill = new KillSwitch(
        1 + Math.floor(random() * counting.passed.length),
      );
      await Promise.race([world.sync({ kill }), kill.killed.promise]);
      points.push(kill.passed.length);
    }
    await world.sync();
    expect({ seed, points, ...(await describeWorld(world)) }).toEqual({
      seed,
      points,
      ...expected,
    });
    await world.nocodb.close();
  }
}, 300_000);

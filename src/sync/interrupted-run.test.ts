import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  describeWorld,
  openWorldWithEveryChange,
} from "../../dev/sync/every-change.ts";
import { seededRandom } from "../../dev/planning/generate.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import type { SyncIssue } from "./result.ts";

const PARTS = 4;
const SEED = 20261224;
const KILLED_TWICE = 250;

let points: string[];
let complete: Awaited<ReturnType<typeof describeWorld>>;
let completeIssues: string[];

const withoutRun = ({ key }: SyncIssue) => key.replace(/:\d{8}T.*$/, "");

async function withNewWorld(
  work: (world: World) => Promise<void>,
): Promise<void> {
  const world = await openWorldWithEveryChange();
  try {
    await work(world);
  } finally {
    await world.nocodb.close();
  }
}

beforeAll(async () => {
  await withNewWorld(async (world) => {
    const kill = new KillSwitch();
    const { issues } = await world.sync({ kill });
    points = kill.passed;
    complete = await describeWorld(world);
    completeIssues = issues.map(withoutRun).toSorted();
  });
});

function everyPoint(part: number): number[] {
  return points
    .map((_, index) => index + 1)
    .filter((point) => point % PARTS === part);
}

test("the runs that are killed hold every kind of change on both sides", () => {
  const count = (name: string) =>
    points.filter((point) => point === `before a write to ${name}`).length;
  expect(count("NocoDB")).toBe(6);
  expect(count("Things")).toBe(9);
  expect(completeIssues).toEqual([
    expect.stringContaining("notes_merged"),
    expect.stringContaining("notes_merged"),
  ]);
});

for (let part = 0; part < PARTS; part++) {
  test.concurrent(
    `killed before and after every write and every line, part ${part + 1}: the next run ends like one complete run`,
    async () => {
      for (const point of everyPoint(part))
        await withNewWorld(async (world) => {
          const where = `${point}: ${await world.killAt(point)}`;
          const { issues, counts } = await world.sync();
          expect({ where, failed: counts.failed }).toEqual({
            where,
            failed: 0,
          });
          expect({ where, ...(await describeWorld(world)) }).toEqual({
            where,
            ...complete,
          });
          expect({ where, keys: issues.map(withoutRun).toSorted() }).toEqual({
            where,
            keys: completeIssues,
          });
          const before = world.writes();
          const again = await world.sync();
          expect({ where, more: world.writes() - before }).toEqual({
            where,
            more: 0,
          });
          expect(again.issues.map(withoutRun).toSorted()).toEqual(
            completeIssues,
          );
        });
    },
    300_000,
  );

  test.concurrent(
    `Killed after a creation, then renamed, at every point, part ${part + 1}: nothing is made twice`,
    async () => {
      for (const point of everyPoint(part))
        await withNewWorld(async (world) => {
          const where = `${point}: ${await world.killAt(point)}`;
          await renameWhatIsNew(world);
          await world.sync();
          const { issues } = await world.sync();
          for (const issue of issues) {
            if (issue.kind !== "unclear_creation") continue;
            expect(issue.projects).toHaveLength(1);
            await world.patch(issue.record.id, {
              "Things UUID": issue.projects[0]!.id,
            });
          }
          const settled = await world.sync();
          expect(settled.issues.map(withoutRun).toSorted()).toEqual(
            completeIssues,
          );
          const { records, projects } = await describeWorld(world);
          expect({ where, records: records.length }).toEqual({
            where,
            records: complete.records.length,
          });
          expect({ where, projects: projects.length }).toEqual({
            where,
            projects: complete.projects.length,
          });
          expect({
            where,
            linked: records.map((row) => row["Things UUID"]).toSorted(),
          }).toEqual({
            where,
            linked: projects.map(({ title }) => String(title)).toSorted(),
          });
        });
    },
    300_000,
  );
}

test("killed twice, at any two points: the third run ends like one complete run", async () => {
  const random = seededRandom(SEED);
  for (let attempt = 0; attempt < KILLED_TWICE; attempt++)
    await withNewWorld(async (world) => {
      const first = 1 + Math.floor(random() * points.length);
      const second = 1 + Math.floor(random() * points.length);
      await world.killAt(first);
      const kill = new KillSwitch(second);
      await Promise.race([world.sync({ kill }), kill.killed.promise]);
      const { issues } = await world.sync();
      const where = { attempt, first, second };
      expect({ where, ...(await describeWorld(world)) }).toEqual({
        where,
        ...complete,
      });
      expect(issues.map(withoutRun).toSorted()).toEqual(completeIssues);
    });
}, 300_000);

async function renameWhatIsNew(world: World): Promise<void> {
  for (const { type, attributes } of world.things.items)
    if (type === "project" && String(attributes["creation-date"]) > "2026-02")
      attributes.title = `Zz ${String(attributes.title).length} qq`;
  for (const { Id, "Things UUID": uuid } of await world.rows())
    if (Number(Id) > 7)
      await world.patch(Id, { "Project Name": `Vv ${String(uuid).length} ww` });
}

afterAll(() => {
  expect(points.length).toBeGreaterThan(80);
});

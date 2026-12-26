import { expect, test } from "bun:test";
import {
  AREAS,
  listedRecords,
  SCENARIOS,
} from "../../dev/scenarios/scenarios.ts";
import {
  describeWorld,
  openWorldWithEveryChange,
} from "../../dev/sync/every-change.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import { withWorld } from "../../dev/sync/test-sync.ts";
import { undoFromJournal } from "../../dev/sync/undo.ts";
import type { SyncIssue } from "./result.ts";

const idOf = (scenario: number, project = 0) =>
  SCENARIOS[scenario]!.things[project]!.id;

const kindOf = ({ kind, project }: SyncIssue) => [kind, project?.title];

test("every scenario on the shared list ends as expected on both sides, and a second run writes nothing", async () => {
  await withWorld({ records: listedRecords() }, async (world) => {
    const { counts, issues } = await world.sync();
    expect(counts).toMatchObject({
      updated: 1,
      linked: 1,
      recordsCreated: 5,
      projectsCreated: 1,
      failed: 0,
    });
    expect(issues.map(kindOf).toSorted()).toEqual([
      ["ambiguous_match", "Sort the seed box"],
      ["ambiguous_match", "Sort the seed box"],
      ["notes_merged", "Build a cedar birdhouse"],
    ]);

    const merged = "Six boards and a tin roof.\n\nSix boards.";
    expect(await world.row("Build a cedar birdhouse")).toMatchObject({
      Goal: merged,
      Status: "Backlog",
      "Things UUID": idOf(0),
    });
    expect(world.things.project("Build a cedar birdhouse")).toMatchObject({
      attributes: { notes: merged, tags: ["Backlog", "Outdoors"] },
    });
    expect(await world.row("Lighthouse notes")).toBeUndefined();
    expect(await world.row("Write the lighthouse field guide")).toMatchObject({
      "Things UUID": idOf(1),
      Status: "On Deck",
    });
    expect((await world.row("Sort the seed box"))!["Things UUID"]).toBeNull();

    const lantern = world.things.project("Design a paper lantern")!;
    expect(lantern.attributes).toMatchObject({
      notes: "Rice paper and bamboo.",
      "area-id": AREAS.Personal,
      tags: ["Potential Projects"],
      when: "someday",
    });
    expect(await world.row("Design a paper lantern")).toMatchObject({
      "Things UUID": lantern.id,
    });

    const added = (await world.rows()).slice(listedRecords().length);
    expect(added.map((row) => row["Project Name"]).toSorted()).toEqual([
      "Fold a thousand paper cranes",
      "Learn to juggle",
      "Map the old orchard",
      "Plan the kite festival",
      'Soup | stew, and "other" broths',
    ]);
    for (const row of added) {
      const { id, attributes } = world.things.project(
        String(row["Project Name"]),
      )!;
      expect(row).toMatchObject({
        "Things UUID": id,
        Status: "Potential Projects",
      });
      expect(attributes.tags).toEqual(["Potential Projects"]);
      expect(row.Goal || "").toBe(attributes.notes ?? "");
    }

    const [before, writes] = [await describeWorld(world), world.writes()];
    const again = await world.sync();
    expect(world.writes()).toBe(writes);
    expect(again.changes).toEqual([]);
    expect(await describeWorld(world)).toEqual(before);
  });
}, 300_000);

test("a run is killed after its first write: the next one makes no duplicates, and the journal puts everything back", async () => {
  const world = await openWorldWithEveryChange();
  const complete = await openWorldWithEveryChange();
  try {
    const before = await describeWorld(world);
    const kill = new KillSwitch();
    await complete.sync({ kill });
    await world.killAt(kill.passed.indexOf("after a write to NocoDB") + 1);
    await world.sync();
    expect(await describeWorld(world)).toEqual(await describeWorld(complete));
    const writes = world.writes();
    await world.sync();
    expect(world.writes()).toBe(writes);

    expect(await undoFromJournal(world)).toHaveLength(3);
    const { records, projects } = await describeWorld(world);
    expect(records).toEqual(expect.arrayContaining(before.records));
    expect(projects).toEqual(expect.arrayContaining(before.projects));
  } finally {
    await world.nocodb.close();
    await complete.nocodb.close();
  }
}, 300_000);

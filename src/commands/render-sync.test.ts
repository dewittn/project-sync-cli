import { expect, test } from "bun:test";
import { project, withWorld } from "../../dev/sync/test-sync.ts";
import { renderDryRun, renderSync } from "./render-sync.ts";

const SHED = project("PShed", "Paint the shed");
const KITE = project("PKite", "Fly the kite", { notes: "Blue silk." });
const NONE_WAITING = { issues: [], deferred: [] };
const FERNS = project("PFerns", "Water the ferns", {
  repeat: { every: 1, unit: "week" },
});
const POND = project("PPond", "Dig a pond", {
  canceled: true,
  "completion-date": "2026-02-01T08:00:00Z",
});

test("An open project with a closed record: the summary names it, and also gone projects and different texts, and a plain sync gives each one line", async () => {
  const records = [
    {
      "Project Name": "Paint the shed",
      Status: "On Hold",
      "Things UUID": SHED.id,
    },
    { "Project Name": "Dig a pond", "Things UUID": POND.id },
    { "Project Name": "Learn to whistle", "Things UUID": "PGone" },
    {
      "Project Name": "Fly the kite",
      Goal: "Red silk.",
      "Things UUID": KITE.id,
    },
    { "Project Name": "Fly a kite" },
    { "Project Name": "Water the ferns", "Things UUID": FERNS.id },
  ];
  await withWorld(
    {
      projects: [SHED, KITE, POND, FERNS],
      records,
      maxNewThingsProjects: 0,
    },
    async (world) => {
      const held = { note: "Blue silk.", goal: "Red silk." };
      const pair = { projectId: KITE.id, recordId: 4, ...held };
      world.files.set(
        "synced-texts.jsonl",
        `${JSON.stringify({ table: world.nocodb.tableId, ...pair })}\n`,
      );
      const result = await world.sync();
      const plain = renderSync(result, NONE_WAITING).split("\n");
      expect(plain).toEqual([
        "Sync finished. Projects: 1 unchanged",
        "Records not added to Things: 1 (--verbose names them)",
        expect.stringContaining("Projects that would be created in Things: 1."),
        "Needs a look: 4",
        "  Paint the shed: still open in Things, record 1 is On Hold",
        "  Dig a pond: canceled in Things, record 2 is still active",
        "  Learn to whistle: no longer in Things, record 3 is still active",
        "  Fly the kite: the note and the Goal of record 4 differ",
        "Nothing is waiting for you.",
      ]);
      const text = renderSync(result, NONE_WAITING, true);
      expect(text).toContain(
        "\nOpen projects whose record is closed: 1\n  Paint the shed: record 1 is On Hold\n",
      );
      expect(text).toContain(
        "\nActive records whose project is not open: 2\n  Dig a pond: record 2. Its project is canceled in Things.\n  Learn to whistle: record 3. Its project is no longer in Things.\n",
      );
      expect(text).toContain(
        "\nNotes and Goals left with different words: 1\n  Fly the kite: record 4. ",
      );
      expect(text).toContain(
        "\nRepeating projects with an active record: 1\n  Water the ferns: record 6. ",
      );
      const label =
        "\nRecords without a project that were not added to Things: 1";
      expect(text).toContain(`${label}\n  Fly a kite: record 5. `);
    },
  );
});

test("the summary mentions what the ignore list names and nobody has", async () => {
  await withWorld(
    { projects: [], decisions: "## Ignored records\n- 11" },
    async (world) => {
      expect(renderSync(await world.sync(), NONE_WAITING)).toContain(
        "\nIn the decisions file, but not found: record 11\n",
      );
    },
  );
});

test("a dry run shows no key for a merge that it only plans, and the sync shows the real one", async () => {
  const records = [
    { "Project Name": "Fly the kite", Goal: "Red.", "Things UUID": KITE.id },
  ];
  await withWorld({ projects: [KITE], records }, async (world) => {
    expect(renderDryRun(await world.plan())).not.toContain("Key:");
    const result = await world.sync();
    const { issues } = result;
    const key = `Key: ${issues[0]!.key}`;
    expect(renderSync(result, result, true)).toContain(key);
    expect(renderDryRun(await world.plan())).toContain(key);
  });
});

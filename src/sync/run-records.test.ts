import { expect, test } from "bun:test";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import { memoryHome, type SavedFiles } from "../../dev/sync/memory-home.ts";
import { openWorldWithEveryChange } from "../../dev/sync/every-change.ts";
import type { HomeFile } from "../home/files.ts";
import { JsonLines } from "./json-lines.ts";
import { RunRecords } from "./run-records.ts";

const NAME: HomeFile = "journal.jsonl";

function homeWith(text: string) {
  const files: SavedFiles = new Map([[NAME, text]]);
  return { files, home: memoryHome(files, new KillSwitch()) };
}

test.each([
  ['{"n":1}\n{"n":2}\n', [{ n: 1 }, { n: 2 }], '{"n":1}\n{"n":2}\n'],
  ['{"n":1}\n{"n":2}', [{ n: 1 }, { n: 2 }], '{"n":1}\n{"n":2}\n'],
  ['{"n":1}\n{"title":"é', [{ n: 1 }], '{"n":1}\n'],
  ['{"n":1}\n12', [{ n: 1 }], '{"n":1}\n'],
  ['{"é":1}\n{"é', [{ é: 1 }], '{"é":1}\n'],
])(
  "a last line that was cut off in %j is repaired at the next entry",
  async (text, entries, kept) => {
    const { files, home } = homeWith(text);
    const lines = await JsonLines.open(home, NAME);
    expect(lines.entries).toEqual(entries);
    expect(files.get(NAME)).toBe(text);
    await lines.append({ n: 3 });
    await lines.append({ n: 4 });
    expect(files.get(NAME)).toBe(`${kept}{"n":3}\n{"n":4}\n`);
  },
);

test("a line in the middle that can't be read stops the command and is named", async () => {
  const { home } = homeWith('{"n":1}\n{"n":\n{"n":3}\n');
  await expect(JsonLines.open(home, NAME)).rejects.toThrow(
    "Line 2 of journal.jsonl in memory cannot be read",
  );
});

test("Every change is journaled before it is sent: when A record is changed, the journal has its id, fields, old and new values", async () => {
  const world = await openWorldWithEveryChange();
  try {
    const rows = new Map((await world.rows()).map((row) => [row.Id, row]));
    const journaled: number[] = [];
    world.interfere = async (stage, { method }) => {
      if (stage === "before" && method !== "GET")
        journaled.push(
          world.journal().filter(({ event }) => event === "change").length,
        );
    };
    await world.sync();
    expect(journaled).toEqual(journaled.toSorted((a, b) => a - b));
    expect(new Set(journaled).size).toBe(journaled.length);

    const entries = world.journal();
    for (const entry of entries) {
      if (entry.event !== "change") continue;
      expect(entry).toMatchObject({
        table: world.nocodb.tableId,
        runId: expect.any(String),
        why: expect.any(String),
      });
      if (entry.side !== "nocodb" || entry.action !== "update") continue;
      const before = rows.get(entry.recordId)!;
      expect(Object.keys(entry.old)).toEqual(Object.keys(entry.new));
      for (const [field, value] of Object.entries(entry.old))
        expect(before[field] ?? null).toEqual(value as string | null);
    }
  } finally {
    await world.nocodb.close();
  }
});

test("A record or project is created: the journal has its id and says that the run created it", async () => {
  const world = await openWorldWithEveryChange();
  try {
    await world.sync();
    const created = world.journal().filter(({ event }) => event === "created");
    const learn = await world.row("Learn the banjo");
    const swans = world.things.project("Fold paper swans")!;
    expect(created).toMatchObject([
      { side: "nocodb", id: learn!.Id, title: "Learn the banjo" },
      { side: "things", id: swans.id, title: "Fold paper swans" },
      { side: "things", title: "Visit seven bridges" },
    ]);
  } finally {
    await world.nocodb.close();
  }
});

test("Many runs later: the records of earlier runs are still there, and the last run is the one described", async () => {
  const world = await openWorldWithEveryChange();
  const lastRun = async () => (await world.parts()).records.lastRun();
  try {
    expect(await lastRun()).toBeUndefined();
    const { runId, counts, issues } = await world.sync();
    expect(await lastRun()).toMatchObject({ runId, counts, issues });
    const first = new Map(world.files);
    for (let count = 0; count < 3; count++) await world.sync();
    for (const [name, text] of first)
      expect(world.files.get(name)).toStartWith(text);
    expect(await lastRun()).toMatchObject({ counts: { unchanged: 8 } });
    await world.killAt(4);
    expect(await lastRun()).toMatchObject({ finishedAt: null, counts: null });
  } finally {
    await world.nocodb.close();
  }
});

test("a creation in another table is not finished in this one", async () => {
  const world = await openWorldWithEveryChange();
  try {
    const home = memoryHome(world.files, new KillSwitch());
    const run = await (
      await RunRecords.open(home, { table: "motherr", isTrial: false })
    ).startRun({ onlyProject: null, syncsStatus: true });
    const change = {
      side: "things",
      action: "create",
      projectId: null,
      recordId: 7,
      title: "Visit seven bridges",
      old: {},
      new: {},
      why: "",
    } as const;
    await run.records.journal.prepare(change, run.stamp).start({}, {});
    const other = await RunRecords.open(home, {
      table: "motherr",
      isTrial: false,
    });
    expect(other.journal.openCreations()).toHaveLength(1);
    expect((await world.parts()).records.journal.openCreations()).toEqual([]);
  } finally {
    await world.nocodb.close();
  }
});

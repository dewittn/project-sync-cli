import { expect, test } from "bun:test";
import { project, withWorld, type World } from "../../dev/sync/test-sync.ts";

const KITE = project("PKite", "Kite with a tail", { notes: "Blue silk." });
const RECORD = {
  "Project Name": "Kite with a tail",
  Goal: "Red silk.",
  "Things UUID": KITE.id,
};
const MERGED = "Blue silk.\n\nRed silk.";
const TWINS = [
  project("PfirstTwin", "Sort the seed box"),
  project("PsecondTwin", "Sort the seed box"),
];
const TWIN_RECORD = { "Project Name": "Sort the seed box" };

test("A sync runs before the review: the merge is still listed, until it is reviewed", async () => {
  await withWorld({ projects: [KITE], records: [RECORD] }, async (world) => {
    const [first] = (await world.sync()).issues;
    expect(first).toMatchObject({
      kind: "notes_merged",
      note: "Blue silk.",
      goal: "Red silk.",
      merged: MERGED,
    });
    expect((await world.sync()).issues).toEqual([first!]);
    expect((await world.plan()).issues).toEqual([first!]);

    world.decisions = `## Reviewed merges\n- ${first!.key}`;
    expect((await world.sync()).issues).toEqual([]);

    await world.patch(1, { Goal: "Green silk." });
    world.things.project("Kite with a tail")!.attributes.notes = "Grey silk.";
    const [later, ...more] = (await world.sync()).issues;
    expect(more).toEqual([]);
    expect(later).toMatchObject({ kind: "notes_merged", note: "Grey silk." });
    expect(later!.key).not.toBe(first!.key);
  });
});

test("Killed between the two halves of a merge: it is finished and listed, although an edit followed on neither side", async () => {
  await withWorld({ projects: [KITE], records: [RECORD] }, async (world) => {
    world.files.set(
      "synced-texts.jsonl",
      `${JSON.stringify({ table: world.nocodb.tableId, projectId: KITE.id, recordId: 1, note: "Older.", goal: "Older." })}\n`,
    );
    await world.killAt(9);
    expect((await world.row("Kite with a tail"))!.Goal).toBe(MERGED);
    const kite = world.things.project("Kite with a tail")!;
    expect(kite.attributes.notes).toBe("Blue silk.");

    const { issues, counts } = await world.sync();
    expect(counts.finished).toBe(1);
    expect(world.things.project("Kite with a tail")!.attributes.notes).toBe(
      MERGED,
    );
    expect(issues).toMatchObject([
      { kind: "notes_merged", note: "Blue silk.", goal: "Red silk." },
    ]);
    const stored = JSON.stringify(world.lines("merges.jsonl"));
    expect(stored).toContain("Blue silk.");
    expect(stored).toContain("Red silk.");
  });
});

test("The problem is gone: the issue is no longer open", async () => {
  await withWorld(
    { projects: TWINS, records: [TWIN_RECORD] },
    async (world) => {
      expect((await world.sync()).issues).toHaveLength(2);
      await world.patch(1, { "Things UUID": TWINS[0]!.id });
      world.things.items.find(
        ({ id }) => id === TWINS[1]!.id,
      )!.attributes.title = "Oil the gate";
      expect((await world.sync()).issues).toEqual([]);
    },
  );
});

test("An ignored project: it is not raised again, and not changed", async () => {
  await withWorld(
    {
      projects: TWINS,
      records: [TWIN_RECORD],
      decisions: `## Ignored projects\n- ${TWINS[0]!.id} | twin\n- ${TWINS[1]!.id}\n## Ignored records\n- 1`,
    },
    async (world) => {
      const { issues, changes } = await world.sync();
      expect({ issues, changes }).toEqual({ issues: [], changes: [] });
      expect(world.writes()).toBe(0);
    },
  );
});

test("An ignored project that has a record: its problems are not raised", async () => {
  const attic = project("PAttic", "Kite in the attic", { area: "Authoring" });
  const kinds = async (decisions: string) => {
    const found: string[] = [];
    await withWorld(
      {
        projects: [attic, KITE],
        records: [{ "Project Name": "Kite", "Things UUID": attic.id }, RECORD],
        things: ({ items }) => {
          for (const { type, attributes } of items)
            if (type === "area" && attributes.title === "Authoring")
              attributes.title = "Attic";
        },
        decisions,
      },
      async (world) => {
        for (const { kind, project: about } of (await world.sync()).issues)
          if (about?.id === attic.id) found.push(kind);
      },
    );
    return found;
  };
  expect(await kinds("")).toEqual(["invalid_value"]);
  expect(await kinds(`## Ignored projects\n- ${attic.id}`)).toEqual([]);
});

test("a deferred issue is counted apart and keeps the question", async () => {
  await withWorld(
    {
      projects: TWINS,
      records: [TWIN_RECORD],
      decisions: `## Deferred issues\n- ambiguous_match:${TWINS[0]!.id} | Which one is it?`,
    },
    async (world) => {
      const { issues, deferred } = await world.sync();
      expect(issues).toMatchObject([{ project: { id: TWINS[1]!.id } }]);
      expect(deferred).toMatchObject([
        {
          question: "Which one is it?",
          issue: { project: { id: TWINS[0]!.id } },
        },
      ]);
    },
  );
});

test("the records of a run say which text both sides hold, and the next run knows which side was edited", async () => {
  const record = { ...RECORD, Goal: "Blue silk." };
  await withWorld({ projects: [KITE], records: [record] }, async (world) => {
    await world.sync();
    expect(world.lines("synced-texts.jsonl")).toMatchObject([
      {
        projectId: KITE.id,
        recordId: 1,
        note: "Blue silk.",
        goal: "Blue silk.",
      },
    ]);
    world.things.project("Kite with a tail")!.attributes.notes = "Grey silk.";
    expect((await world.sync()).issues).toEqual([]);
    expect((await world.row("Kite with a tail"))!.Goal).toBe("Grey silk.");
    await world.patch(1, { Goal: "Green silk." });
    expect((await world.sync()).issues).toEqual([]);
    expect(world.things.project("Kite with a tail")!.attributes.notes).toBe(
      "Green silk.",
    );
  });
});

for (const [name, memory] of [
  ["missing", undefined],
  ["older than the last sync", "Two syncs ago."],
  ["of another table", "Blue silk."],
] as const)
  test(`A machine has not seen the latest sync: with a text that is ${name}, both are merged and neither is lost`, async () => {
    await withWorld({ projects: [KITE], records: [RECORD] }, async (world) => {
      const table = name.startsWith("of") ? "motherr" : world.nocodb.tableId;
      const texts = { note: memory, goal: memory };
      const pair = { table, projectId: KITE.id, recordId: 1, ...texts };
      if (memory)
        world.files.set("synced-texts.jsonl", `${JSON.stringify(pair)}\n`);
      const { issues } = await world.sync();
      expect(issues).toMatchObject([{ kind: "notes_merged" }]);
      expect((await world.row("Kite with a tail"))!.Goal).toBe(MERGED);
    });
  });

test("One project only: the others are left alone on both sides", async () => {
  const other = project("Pother", "Bridge of twigs", { notes: "Glue." });
  await withWorld(
    {
      projects: [KITE, other, ...TWINS],
      records: [RECORD, { "Project Name": "Visit seven bridges" }, TWIN_RECORD],
    },
    async (world) => {
      const { changes, issues } = await world.sync({ onlyProject: KITE.id });
      expect(new Set(changes.map(({ projectId }) => projectId))).toEqual(
        new Set([KITE.id]),
      );
      expect(issues).toMatchObject([{ project: { id: KITE.id } }]);
      expect(await world.rows()).toHaveLength(3);
      await expect(world.sync({ onlyProject: "PGone" })).rejects.toThrow(
        /^Things has no project with the UUID/,
      );
    },
  );
});

test("--no-status-sync leaves every status tag alone and does the rest", async () => {
  const tagged = project("PTagged", "Bridge of twigs", {
    notes: "Glue.",
    tags: ["Backlog"],
  });
  const records = [
    {
      "Project Name": "Bridge",
      Status: "On Deck",
      "Things UUID": tagged.id,
    },
    { "Project Name": "Visit seven lakes", Status: "On Deck" },
  ];
  await withWorld({ projects: [tagged], records }, async (world) => {
    const { changes } = await world.sync({ syncsStatus: false });
    expect(changes).not.toBeEmpty();
    expect(world.things.project("Bridge of twigs")!.attributes.tags).toEqual([
      "Backlog",
    ]);
    expect(
      world.things.project("Visit seven lakes")!.attributes.tags,
    ).toBeUndefined();
    expect(await world.row("Bridge of twigs")).toBeDefined();
    await world.sync();
    expect(world.things.project("Bridge of twigs")!.attributes.tags).toEqual([
      "On Deck",
    ]);
  });
});

test("a token in Things stops the run before anything is written", async () => {
  await withWorld({ projects: [KITE], records: [RECORD] }, async (world) => {
    const { token } = world.nocodb;
    world.things.project("Kite with a tail")!.attributes.notes = `x${token}x`;
    await expect(world.sync()).rejects.toThrow("holds the NocoDB token");
    expect(world.writes()).toBe(0);
    expect([...world.files.values()].join()).not.toContain(token);
  });
});

for (const [what, remove] of [
  ["its project is ignored", undefined],
  [
    "its project is in the Trash",
    (world: World) => {
      world.things.project("Kite with a tail")!.attributes.trashed = true;
    },
  ],
  [
    "its project no longer exists",
    (world: World) => {
      const { items } = world.things;
      items.splice(
        items.findIndex(({ id }) => id === KITE.id),
        1,
      );
    },
  ],
  ["its record no longer exists", (world: World) => world.remove(1)],
] as const)
  test(`Nothing left to review: a merge is no longer listed when ${what}`, async () => {
    await withWorld({ projects: [KITE], records: [RECORD] }, async (world) => {
      expect((await world.sync()).issues).toHaveLength(1);
      if (!remove) world.decisions = `## Ignored projects\n- ${KITE.id}`;
      await remove?.(world);
      const { issues } = await world.sync();
      expect(issues.filter(({ kind }) => kind === "notes_merged")).toEqual([]);
    });
  });

test("an ignored project in the Trash counts as found", async () => {
  await withWorld(
    {
      projects: [project("PKite", "Kite", { trashed: true })],
      decisions: `## Ignored projects\n- ${KITE.id}`,
    },
    async (world) => {
      expect((await world.sync()).unknownDecisions).toEqual([]);
    },
  );
});

test("a deferred or reviewed key that matches nothing is only mentioned", async () => {
  await withWorld({ projects: [KITE], records: [RECORD] }, async (world) => {
    const [merge] = (await world.sync()).issues;
    const failed = "write_failed:record-9";
    const sections = (deferred: string, reviewed: string) =>
      `## Deferred issues\n- ${deferred} | Which?\n- ${failed} | Why?\n## Reviewed merges\n- ${reviewed}`;
    const typo = `notes_merged:${KITE.id}:1`;
    world.decisions = sections("ambiguous_match:PGone", typo);
    expect((await world.plan()).unknownDecisions).toEqual([
      "deferred ambiguous_match:PGone",
      `reviewed ${typo}`,
    ]);
    expect((await world.sync()).unknownDecisions).toEqual([
      "deferred ambiguous_match:PGone",
      `deferred ${failed}`,
      `reviewed ${typo}`,
    ]);
    world.decisions = `## Reviewed merges\n- ${merge!.key}`;
    expect((await world.sync()).unknownDecisions).toEqual([]);
  });
});

test("an id in the ignore list that does not exist is only mentioned", async () => {
  const decisions = `## Ignored projects\n- PGonexxxxxxxxxxxxxxxxx\n- ${KITE.id}\n## Ignored records\n- 11 | meant 1\n- 1`;
  await withWorld(
    { projects: [KITE], records: [RECORD], decisions },
    async (world) => {
      expect((await world.sync()).unknownDecisions).toEqual([
        "project PGonexxxxxxxxxxxxxxxxx",
        "record 11",
      ]);
    },
  );
});

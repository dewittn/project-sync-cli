import { expect, test } from "bun:test";
import { describeWorld } from "../../dev/sync/every-change.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import { project, type World, withWorld } from "../../dev/sync/test-sync.ts";
import { WriteFailure } from "../things/errors.ts";
import type { ThingsItem } from "../things/items.ts";
import { runSync } from "./engine.ts";
import type { SyncIssue, SyncResult, WriteFailedIssue } from "./result.ts";

const BRIDGE = project("PBridge", "Bridge of twigs", {
  notes: "Glue, not nails.",
  area: "Personal",
});
const KITE = project("PKite", "Kite with a tail", { tags: ["Backlog"] });
const OTHERS = [BRIDGE, KITE];
const LINKED_KITE = {
  "Project Name": "Kite",
  Status: "Backlog",
  "Things UUID": KITE.id,
};
const UNLINKED = { "Project Name": "Seven spoons", Status: "Backlog" };

function failuresOf({ issues }: SyncResult): WriteFailedIssue[] {
  return issues.filter(
    (issue: SyncIssue): issue is WriteFailedIssue =>
      issue.kind === "write_failed",
  );
}

function interfereOnce(
  world: World,
  when: "before" | "after",
  method: string,
  answer: () => Response | Promise<Response | void> | void,
): void {
  let isDone = false;
  world.interfere = async (stage, request) => {
    if (isDone || stage !== when || request.method !== method) return;
    isDone = true;
    return answer();
  };
}

async function leaveUnclearCreation(world: World): Promise<ThingsItem> {
  world.things.breakOn = ({ items }) =>
    isCreation(items) ? "no answer" : undefined;
  await world.sync();
  world.things.breakOn = () => undefined;
  const made = world.things.project("Seven spoons")!;
  made.attributes.title = "Eight ladles";
  return made;
}

const isCreation = (items: unknown) =>
  JSON.stringify(items).includes('"create"');

const inFuture = (ms: number) =>
  new Date(Date.now() + ms).toISOString().replace(/\.\d+Z$/, "Z");

function addLater(world: World, title: string, ms: number): void {
  world.things.items.push(
    project("PaLsoNow", title, { "creation-date": inFuture(ms) }),
  );
}

async function pointAfter(
  options: Parameters<typeof withWorld>[0],
  name: string,
  offset: number,
): Promise<number> {
  const kill = new KillSwitch();
  await withWorld(options, async (world) => void (await world.sync({ kill })));
  return kill.passed.indexOf(name) + 1 + offset;
}

const broken = () => new Response("{}", { status: 500 });
const refused = () => Response.json({ msg: "no" }, { status: 400 });

test("A write fails: the other projects are still processed and the failure is listed as an issue", async () => {
  await withWorld(
    { projects: OTHERS, records: [LINKED_KITE] },
    async (world) => {
      interfereOnce(world, "before", "PATCH", refused);
      const result = await world.sync();
      const [failure, ...more] = failuresOf(result);
      expect(more).toEqual([]);
      expect(failure).toMatchObject({
        project: { id: KITE.id },
        written: "no",
        why: expect.stringContaining("HTTP 400"),
        allowed: ["retry", "defer"],
      });
      expect(result.counts).toMatchObject({ failed: 1, recordsCreated: 1 });
      expect(await world.row("Bridge of twigs")).toBeDefined();
      expect(await world.row("Kite")).toBeDefined();
    },
  );
});

test("a write that Things refuses fails alone, and the record keeps its change", async () => {
  const waiting = { ...LINKED_KITE, Status: "On Deck" };
  await withWorld(
    {
      projects: OTHERS,
      records: [waiting],
      things: (data) =>
        void (data.items = data.items.filter(
          ({ type, attributes }) =>
            type !== "tag" || attributes.title !== "On Deck",
        )),
    },
    async (world) => {
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        { project: { id: KITE.id }, written: "no" },
      ]);
      expect(await world.row("Kite with a tail")).toBeDefined();
      expect(world.things.project("Kite with a tail")!.attributes.tags).toEqual(
        ["Backlog"],
      );
      expect(result.counts.recordsCreated).toBe(1);
    },
  );
});

test("The read-back differs: that project gets an issue, and the next run settles", async () => {
  await withWorld(
    { projects: [KITE], records: [LINKED_KITE] },
    async (world) => {
      interfereOnce(world, "after", "PATCH", () =>
        world.patch(1, { "Project Name": "Kite with a t" }),
      );
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        {
          written: "yes",
          why: expect.stringContaining(
            'reads back with a different "Project Name"',
          ),
        },
      ]);
      const again = await world.sync();
      expect(again.issues).toEqual([]);
      expect(await world.row("Kite with a tail")).toBeDefined();
    },
  );
});

test("Things changes the text it is given, only in its formatting: the next runs write neither side and list nothing", async () => {
  const goal = "One.\n\nTwo.\n\nThree.";
  await withWorld(
    {
      projects: [KITE],
      records: [{ ...LINKED_KITE, Goal: goal }],
      faults: { joinsParagraphs: true },
    },
    async (world) => {
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        { written: "yes", why: expect.stringContaining("reads back differ") },
      ]);
      const writes = world.writes();
      for (let week = 0; week < 2; week++) {
        const next = await world.sync();
        expect(next.issues).toEqual([]);
        expect(next.report.differentTexts).toEqual([]);
      }
      expect(world.writes()).toBe(writes);
      expect((await world.row("Kite with a tail"))!.Goal).toBe(goal);
    },
  );
});

test("One side saved the text differently: a Goal that NocoDB cuts off is never copied over the note, and is listed until it is edited later", async () => {
  const note = "Six boards, two nails and a tin roof.";
  const cut = "Six boards, two nai";
  await withWorld(
    {
      projects: [project("PKite", "Kite", { notes: note, tags: ["Backlog"] })],
      records: [{ ...LINKED_KITE, Goal: "Short." }],
    },
    async (world) => {
      const { tableId } = world.nocodb;
      const known = { table: tableId, projectId: KITE.id, recordId: 1 };
      world.files.set(
        "synced-texts.jsonl",
        `${JSON.stringify({ ...known, note: "Short.", goal: "Short." })}\n`,
      );
      interfereOnce(world, "after", "PATCH", () =>
        world.patch(1, { Goal: cut }),
      );
      expect(failuresOf(await world.sync())).toMatchObject([
        { written: "yes", why: expect.stringContaining('different "Goal"') },
      ]);
      const writes = world.writes();
      for (let week = 0; week < 2; week++) {
        const { issues, report } = await world.sync();
        expect(issues).toEqual([]);
        expect(report.differentTexts).toMatchObject([
          { project: { id: KITE.id }, record: { id: 1 } },
        ]);
      }
      expect(world.writes()).toBe(writes);
      expect(world.things.project("Kite")!.attributes.notes).toBe(note);

      await world.patch(1, { Goal: "Blue silk." });
      expect((await world.sync()).issues).toMatchObject([
        { kind: "notes_merged", note, goal: "Blue silk." },
      ]);
    },
  );
});

test("Things saves a merged text differently: both texts are kept, the runs settle, and the merge waits for its review", async () => {
  await withWorld(
    {
      projects: [BRIDGE],
      records: [
        {
          "Project Name": "Bridge of twigs",
          Goal: "Forty twigs.",
          "Things UUID": BRIDGE.id,
        },
      ],
      faults: { joinsParagraphs: true },
    },
    async (world) => {
      await world.sync();
      const writes = world.writes();
      await world.sync();
      const last = await world.sync();
      expect(world.writes()).toBe(writes);
      expect((await world.row("Bridge of twigs"))!.Goal).toBe(
        "Glue, not nails.\n\nForty twigs.",
      );
      expect(last.issues.map(({ kind }) => kind)).toEqual(["notes_merged"]);
    },
  );
});

test("half a merge that is finished, and that Things saves differently, is left as it is", async () => {
  const options = {
    projects: [project("PKite", "Kite", { notes: "Blue.", tags: ["Backlog"] })],
    records: [{ ...LINKED_KITE, Goal: "Red." }],
    faults: { joinsParagraphs: true },
  };
  const point = await pointAfter(options, "after a write to NocoDB", 1);
  await withWorld(options, async (world) => {
    await world.killAt(point);
    expect(failuresOf(await world.sync())).toMatchObject([
      { why: expect.stringContaining("reads back differently") },
    ]);
    const writes = world.writes();
    expect((await world.sync()).issues).toMatchObject([
      { kind: "notes_merged" },
    ]);
    expect(world.writes()).toBe(writes);
    expect((await world.row("Kite"))!.Goal).toBe("Blue.\n\nRed.");
  });
});

test.each(["Things", "NocoDB"])(
  "an edited text that did not reach %s is sent again by the next run",
  async (side) => {
    const kite = project("PKite", "Kite", {
      notes: side === "NocoDB" ? "New." : "Old.",
      tags: ["Backlog"],
    });
    const record = {
      ...LINKED_KITE,
      Goal: side === "Things" ? "New." : "Old.",
    };
    await withWorld({ projects: [kite], records: [record] }, async (world) => {
      const pair = {
        projectId: KITE.id,
        recordId: 1,
        note: "Old.",
        goal: "Old.",
      };
      world.files.set(
        "synced-texts.jsonl",
        `${JSON.stringify({ table: world.nocodb.tableId, ...pair })}\n`,
      );
      world.things.breakOn = () => {
        world.things.project("Kite")!.attributes.notes = "Old.";
        return "no answer";
      };
      interfereOnce(world, "before", "PATCH", () => Response.json([{ Id: 1 }]));
      expect(failuresOf(await world.sync())).toHaveLength(1);
      world.things.breakOn = () => undefined;
      expect((await world.sync()).issues).toEqual([]);
      expect(world.things.project("Kite")!.attributes.notes).toBe("New.");
      expect((await world.row("Kite"))!.Goal).toBe("New.");
    });
  },
);

test("Things saves notes differently and its answers are lost every week: the note does not grow", async () => {
  await withWorld(
    {
      projects: [
        project("PKite", "Kite", {
          notes: "Blue.\n\nSilk.",
          tags: ["Backlog"],
        }),
      ],
      records: [{ ...LINKED_KITE, Goal: "Red." }],
      faults: { joinsParagraphs: true },
    },
    async (world) => {
      world.things.breakOn = () => "no answer";
      for (let week = 0; week < 4; week++) await world.sync();
      expect(world.things.project("Kite")!.attributes.notes).toBe(
        "Blue.\nSilk.\nRed.",
      );
      expect((await world.row("Kite"))!.Goal).toBe("Blue.\n\nSilk.\n\nRed.");
    },
  );
});

test("killed after a project was made with a damaged note: the Goal it came from stays whole", async () => {
  const goal = "One.\n\nTwo.";
  const options = { projects: [], records: [{ ...UNLINKED, Goal: goal }] };
  const damage = (world: World) =>
    void (world.things.project("Seven spoons")!.attributes.notes = "One.\nTw");
  await withWorld(options, async (world) => {
    const point = await pointAfter(options, "after a write to Things", 2);
    await world.killAt(point);
    damage(world);
    const { counts } = await world.sync();
    expect(counts.finished).toBe(1);
    const row = await world.row("Seven spoons");
    expect(row!.Goal).toContain(goal);
    expect(world.things.project("Seven spoons")!.attributes.notes).toContain(
      goal,
    );
  });
});

for (const [stage, was] of [
  ["before", "was not made"],
  ["after", "was made"],
] as const)
  test(`a record that may have been made and ${was} exists once after the next run`, async () => {
    await withWorld({ projects: [BRIDGE] }, async (world) => {
      interfereOnce(world, stage, "POST", broken);
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        { written: "maybe", notTried: [{ new: { tags: expect.any(Array) } }] },
      ]);
      expect(world.things.writes).toEqual([]);
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.rows()).toHaveLength(1);
      expect(await world.row("Bridge of twigs")).toMatchObject({
        "Things UUID": BRIDGE.id,
      });
    });
  });

test("a record that was made without its UUID is linked, although its title is new", async () => {
  await withWorld({ projects: [BRIDGE] }, async (world) => {
    interfereOnce(world, "after", "POST", () =>
      world.patch(1, { "Things UUID": null, "Project Name": "Renamed" }),
    );
    await world.sync();
    await world.patch(1, { "Things UUID": null, "Project Name": "Renamed" });
    await world.sync();
    expect(await world.rows()).toHaveLength(1);
  });
});

test("It is not certain whether a project was created: the record and the projects without a record are listed on every run, and nothing is linked or created for them", async () => {
  await withWorld(
    { projects: OTHERS, records: [LINKED_KITE, UNLINKED] },
    async (world) => {
      const made = await leaveUnclearCreation(world);
      addLater(world, "Nine forks", 5_000);
      const before = world.writes();
      for (let week = 0; week < 2; week++) {
        const { issues } = await world.sync();
        expect(issues).toMatchObject([
          {
            kind: "unclear_creation",
            record: { id: 2, title: "Seven spoons" },
            projects: [{ title: "Eight ladles" }, { title: "Nine forks" }],
          },
        ]);
      }
      expect(world.writes()).toBe(before);

      await world.patch(2, { "Things UUID": made.id });
      expect((await world.sync()).issues).toEqual([]);
      expect(await world.row("Eight ladles")).toBeDefined();
      expect(await world.row("Nine forks")).toBeDefined();
      expect(await world.rows()).toHaveLength(4);
      expect(world.journal()).toContainEqual(
        expect.objectContaining({ event: "created", id: made.id }),
      );
    },
  );
});

test("a creation that Things carries out after prjsync gave up is asked about, although it was renamed", async () => {
  await withWorld({ projects: [], records: [UNLINKED] }, async (world) => {
    const made = await leaveUnclearCreation(world);
    made.attributes["creation-date"] = inFuture(300_000);
    const [items, writes] = [world.things.items.length, world.writes()];
    expect((await world.sync()).issues).toMatchObject([
      { kind: "unclear_creation", projects: [{ id: made.id }] },
    ]);
    expect(world.things.items).toHaveLength(items);
    expect(world.writes()).toBe(writes);
  });
});

test("an empty project of someone else is not taken for the one that was asked for", async () => {
  const bare = { "Project Name": "Visit seven bridges" };
  await withWorld({ projects: [], records: [bare] }, async (world) => {
    world.things.breakOn = () => "no answer";
    await world.sync();
    world.things.breakOn = () => undefined;
    world.things.project("Visit seven bridges")!.attributes.title =
      "Buy oat milk";
    expect((await world.sync()).issues).toMatchObject([
      { kind: "unclear_creation", projects: [{ title: "Buy oat milk" }] },
    ]);
    expect(await world.rows()).toMatchObject([
      { ...bare, "Things UUID": null },
    ]);
  });
});

test("Nothing was created after all: older projects don't count, and the next run creates it", async () => {
  await withWorld(
    { projects: OTHERS, records: [LINKED_KITE, UNLINKED] },
    async (world) => {
      const made = await leaveUnclearCreation(world);
      made.attributes["creation-date"] = inFuture(-60_000);
      const next = await world.sync();
      expect(next.issues).toEqual([]);
      expect(next.counts).toMatchObject({
        projectsCreated: 1,
        recordsCreated: 1,
      });
      expect((await world.row("Seven spoons"))!["Things UUID"]).toBe(
        world.things.project("Seven spoons")!.id,
      );
    },
  );
});

test("a project that the journal knows from another creation is not asked about", async () => {
  const records = [UNLINKED, { ...UNLINKED, "Project Name": "Oil the gate" }];
  await withWorld({ projects: [], records }, async (world) => {
    let creations = 0;
    world.things.breakOn = ({ items }) =>
      isCreation(items) && ++creations === 1 ? "no answer" : undefined;
    interfereOnce(world, "before", "PATCH", refused);
    await world.sync();
    const [unclear, known] = [
      world.things.project("Seven spoons")!,
      world.things.project("Oil the gate")!,
    ];
    unclear.attributes.title = "Eight ladles";
    const { issues } = await world.sync();
    expect(issues).toMatchObject([
      { kind: "unclear_creation", projects: [{ id: unclear.id }] },
    ]);
    expect((await world.row("Oil the gate"))!["Things UUID"]).toBe(known.id);
  });
});

test("Only one project can be the created one, and it has the title: an unclear creation that is linked by its title is named in the journal", async () => {
  await withWorld({ projects: [], records: [UNLINKED] }, async (world) => {
    const made = await leaveUnclearCreation(world);
    made.attributes.title = "Seven spoons";
    const next = await world.sync();
    expect(next.issues).toEqual([]);
    expect(next.counts.linked).toBe(1);
    const [change] = world.journal();
    expect(world.journal()).toContainEqual(
      expect.objectContaining({
        event: "created",
        side: "things",
        changeId: (change as { id: string }).id,
        id: made.id,
      }),
    );
    addLater(world, "Nine forks", 5_000);
    expect((await world.sync()).issues).toEqual([]);
  });
});

test("an older project that gets the record's title is linked, and the journal does not call it created", async () => {
  const older = project("POlder", "Oil the gate", {
    completed: true,
    "completion-date": "2026-02-01T08:00:00Z",
  });
  await withWorld({ projects: [older], records: [UNLINKED] }, async (world) => {
    const made = await leaveUnclearCreation(world);
    made.attributes["creation-date"] = inFuture(-60_000);
    made.attributes.trashed = true;
    const { attributes } = world.things.project("Oil the gate")!;
    attributes.title = "Seven spoons";
    delete attributes.completed;
    delete attributes["completion-date"];
    expect((await world.sync()).counts.linked).toBe(1);
    expect((await world.row("Seven spoons"))!["Things UUID"]).toBe(older.id);
    expect(world.journal()).not.toContainEqual(
      expect.objectContaining({ event: "created", side: "things" }),
    );
    expect((await world.sync()).issues).toEqual([]);
  });
});

test("a project that may be the one asked for is not linked to another record with its title", async () => {
  const other = { "Project Name": "Eight ladles", Status: "On Hold" };
  await withWorld(
    { projects: [], records: [UNLINKED, other] },
    async (world) => {
      await leaveUnclearCreation(world);
      await world.patch(2, { Status: null });
      expect((await world.sync()).issues).toMatchObject([
        { kind: "unclear_creation", record: { id: 1 } },
      ]);
      expect((await world.row("Eight ladles"))!["Things UUID"]).toBeNull();
    },
  );
});

test("two unclear creations at the same time are both linked when each project has the title of its record, and both asked about when one does not", async () => {
  const records = [UNLINKED, { ...UNLINKED, "Project Name": "Oil the gate" }];
  await withWorld({ projects: [], records }, async (world) => {
    const made = await leaveUnclearCreation(world);
    const gate = world.things.project("Oil the gate")!;
    const { issues } = await world.sync();
    const projects = [{ id: made.id }, { id: gate.id }];
    expect(issues).toHaveLength(2);
    for (const issue of issues)
      expect(issue).toMatchObject({
        projects: expect.arrayContaining(
          projects.map((one) => expect.objectContaining(one)),
        ),
      });
    expect((await world.rows()).map((row) => row["Things UUID"])).toEqual([
      null,
      null,
    ]);
    made.attributes.title = "Seven spoons";
    const settled = await world.sync();
    expect(settled.issues).toEqual([]);
    expect(settled.counts.linked).toBe(2);
    expect(await world.rows()).toHaveLength(2);
  });
});

test("a project that is certain for one unclear creation is not asked about for an earlier one", async () => {
  const records = [UNLINKED, { ...UNLINKED, "Project Name": "Oil the gate" }];
  await withWorld({ projects: [], records }, async (world) => {
    const made = await leaveUnclearCreation(world);
    made.attributes["creation-date"] = inFuture(-300_000);
    const [first, ...rest] = world.files.get("journal.jsonl")!.split("\n");
    const earlier = { ...JSON.parse(first!), time: inFuture(-600_000) };
    world.files.set(
      "journal.jsonl",
      [JSON.stringify(earlier), ...rest].join("\n"),
    );
    const { issues, counts } = await world.sync();
    expect(counts.linked).toBe(1);
    expect(issues).toMatchObject([
      { record: { title: "Seven spoons" }, projects: [{ id: made.id }] },
    ]);
  });
});

test("someone gives a new project the title of the one that was asked for: with another project in doubt, neither is linked", async () => {
  await withWorld({ projects: [], records: [UNLINKED] }, async (world) => {
    await leaveUnclearCreation(world);
    addLater(world, "Seven spoons", 5_000);
    const writes = world.writes();
    expect((await world.sync()).issues).toMatchObject([
      {
        kind: "unclear_creation",
        projects: [{ title: "Eight ladles" }, { title: "Seven spoons" }],
      },
    ]);
    expect(world.writes()).toBe(writes);
  });
});

for (const [what, decide] of [
  ["its record", () => "## Ignored records\n- 2 | not this one"],
  ["the project", (id: string) => `## Ignored projects\n- ${id}`],
] as const)
  test(`an unclear creation is settled when ${what} is ignored`, async () => {
    await withWorld(
      { projects: OTHERS, records: [LINKED_KITE, UNLINKED] },
      async (world) => {
        const made = await leaveUnclearCreation(world);
        expect((await world.sync()).issues).toHaveLength(1);
        expect(await world.row("Eight ladles")).toBeUndefined();
        world.decisions = decide(made.id);
        expect((await world.sync()).issues).toEqual([]);
        const isRecordIgnored = what === "its record";
        expect((await world.row("Eight ladles")) !== undefined).toBe(
          isRecordIgnored,
        );
        expect(world.things.project("Seven spoons") === undefined).toBe(
          isRecordIgnored,
        );
      },
    );
  });

test("a record that was closed after an unclear creation is still asked about", async () => {
  await withWorld(
    { projects: OTHERS, records: [LINKED_KITE, UNLINKED] },
    async (world) => {
      await leaveUnclearCreation(world);
      await world.patch(2, { Status: "On Hold" });
      const [items, writes] = [world.things.items.length, world.writes()];
      expect((await world.sync()).issues).toMatchObject([
        { kind: "unclear_creation" },
      ]);
      expect(world.things.items).toHaveLength(items);
      expect(world.writes()).toBe(writes);
    },
  );
});

test("a record that changed since it was read: no project is made for it", async () => {
  await withWorld(
    { projects: [BRIDGE], records: [UNLINKED] },
    async (world) => {
      interfereOnce(world, "after", "POST", () =>
        world.patch(1, { "Project Name": "Eight ladles" }),
      );
      const items = world.things.items.length;
      expect(failuresOf(await world.sync())).toMatchObject([
        { written: "no", why: expect.stringContaining("has changed since") },
      ]);
      expect(world.things.items).toHaveLength(items);
    },
  );
});

test("a merge that can't be finished stops the other changes for its project", async () => {
  await withWorld(
    {
      projects: [BRIDGE],
      records: [
        {
          "Project Name": "Bridge of twigs",
          Goal: "Forty twigs.",
          Status: "Backlog",
          "Things UUID": BRIDGE.id,
        },
      ],
    },
    async (world) => {
      interfereOnce(world, "after", "PATCH", () => {
        world.things.project("Bridge of twigs")!.attributes.repeat = {
          every: 1,
          unit: "week",
        };
      });
      await world.sync();
      delete world.things.project("Bridge of twigs")!.attributes.repeat;
      const parts = await world.parts();
      const scope = { onlyProject: null, syncsStatus: true };
      const run = await parts.records.startRun(scope);
      const failure = new WriteFailure({
        what: "Writing the note of",
        title: "Bridge of twigs",
        reason: "Things refused it",
        written: "no",
      });
      const things = {
        ...parts.things,
        writeNote: async () => ({ ok: false as const, failure }),
      };
      const result = await runSync({ ...parts, things }, scope, run);
      expect(failuresOf(result)).toMatchObject([
        { notTried: [{ new: { tags: ["Backlog"] } }] },
      ]);
      expect(
        world.things.project("Bridge of twigs")!.attributes.tags,
      ).toBeUndefined();
    },
  );
});

test("a mistake in one change becomes an issue, and the others go on", async () => {
  await withWorld(
    { projects: OTHERS, records: [LINKED_KITE] },
    async (world) => {
      const parts = await world.parts();
      const scope = { onlyProject: null, syncsStatus: true };
      const run = await parts.records.startRun(scope);
      const things = {
        ...parts.things,
        setStatusTag: () => Promise.reject(new TypeError("x is undefined")),
      };
      const result = await runSync({ ...parts, things }, scope, run);
      expect(failuresOf(result)).toMatchObject([
        { written: "no", why: "This is a mistake in prjsync: x is undefined" },
      ]);
      expect(await world.row("Kite with a tail")).toBeDefined();
    },
  );
});

test("a sync of one project tells about an unclear creation that holds it up", async () => {
  await withWorld({ projects: OTHERS, records: [UNLINKED] }, async (world) => {
    const made = await leaveUnclearCreation(world);
    const { issues } = await world.sync({ onlyProject: made.id });
    expect(issues).toMatchObject([{ kind: "unclear_creation" }]);
    const other = await world.sync({ onlyProject: BRIDGE.id });
    expect(other.issues).toEqual([]);

    world.things.items.push(
      project("POlder", "Seven spoons", { "creation-date": inFuture(-60_000) }),
    );
    const held = await world.sync({ onlyProject: project("POlder", "").id });
    expect(held.changes).toEqual([]);
    expect(held.issues).toMatchObject([{ kind: "unclear_creation" }]);
  });
});

test("an unclear creation does not count toward the limit of new projects", async () => {
  await withWorld(
    { projects: [], records: [UNLINKED], maxNewThingsProjects: 2 },
    async (world) => {
      await leaveUnclearCreation(world);
      for (const name of ["Oil the gate", "Dig a pond"])
        await world.insert({ "Project Name": name, Status: "Backlog" });
      const { counts, report } = await world.sync();
      expect(counts.projectsCreated).toBe(2);
      expect(report.heldBack).toEqual([]);
    },
  );
});

test("a project that Things gives another title is linked at once, and never made again", async () => {
  await withWorld(
    {
      projects: [KITE],
      records: [LINKED_KITE, UNLINKED],
      faults: { overrides: { title: "Changed by Things" } },
    },
    async (world) => {
      const result = await world.sync();
      expect(failuresOf(result)).not.toEqual([]);
      const made = world.things.items.filter(
        ({ attributes }) =>
          String(attributes["creation-date"] ?? "") > "2026-02",
      );
      expect(made).toHaveLength(1);
      expect((await world.rows())[1]).toMatchObject({
        "Things UUID": made[0]!.id,
      });
      const count = world.things.items.length;
      await world.sync();
      expect(world.things.items).toHaveLength(count);
    },
  );
});

test("a project whose link fails is linked by the next run, not made again", async () => {
  await withWorld(
    { projects: [BRIDGE], records: [UNLINKED] },
    async (world) => {
      interfereOnce(world, "before", "PATCH", broken);
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        { project: { title: "Seven spoons" }, written: "maybe" },
      ]);
      const made = world.things.project("Seven spoons")!;
      made.attributes.title = "Eight ladles";
      const count = world.things.items.length;
      expect((await world.sync()).issues).toEqual([]);
      expect(world.things.items).toHaveLength(count);
      expect(await world.rows()).toHaveLength(2);
    },
  );
});

test("an edit in NocoDB after the read is not overwritten", async () => {
  await withWorld(
    { projects: OTHERS, records: [LINKED_KITE] },
    async (world) => {
      interfereOnce(world, "after", "POST", () =>
        world.patch(1, { Goal: "Typed just now." }),
      );
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        {
          project: { id: KITE.id },
          written: "no",
          why: expect.stringContaining("has changed since it was read"),
        },
      ]);
      expect((await world.row("Kite"))!.Goal).toBe("Typed just now.");
      await world.sync();
      expect((await world.row("Kite with a tail"))!.Goal).toBe(
        "Typed just now.",
      );
      expect(world.things.project("Kite with a tail")!.attributes.notes).toBe(
        "Typed just now.",
      );
    },
  );
});

test("an edit of the note after the read is not overwritten, and neither text is lost", async () => {
  const record = { ...LINKED_KITE, "Project Name": "Kite with a tail" };
  await withWorld(
    { projects: OTHERS, records: [{ ...record, Goal: "Red silk." }] },
    async (world) => {
      interfereOnce(world, "after", "POST", () => {
        world.things.project("Kite with a tail")!.attributes.notes =
          "Blue silk.";
      });
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        { why: expect.stringContaining("the note has changed") },
      ]);
      await world.sync();
      for (const text of [
        world.things.project("Kite with a tail")!.attributes.notes,
        (await world.row("Kite with a tail"))!.Goal,
      ]) {
        expect(text).toContain("Red silk.");
        expect(text).toContain("Blue silk.");
      }
    },
  );
});

test("a record that someone adds after the read is not added again", async () => {
  await withWorld(
    { projects: [KITE, BRIDGE], records: [LINKED_KITE] },
    async (world) => {
      let reads = 0;
      world.interfere = async (stage, { method, path }) => {
        if (stage === "after" && method === "GET" && path.includes("limit="))
          if (++reads === 1)
            await world.insert({ "Project Name": "Bridge of twigs" });
      };
      const result = await world.sync();
      expect(failuresOf(result)).toMatchObject([
        { written: "no", why: expect.stringContaining("has appeared since") },
      ]);
      expect(await world.rows()).toHaveLength(2);
    },
  );
});

test.each(["NocoDB", "Things"])(
  "A source cannot be reached: when %s is not read whole, nothing changes and the message names it",
  async (side) => {
    await withWorld(
      {
        projects: OTHERS,
        records: [LINKED_KITE],
        things: (data) => {
          if (side === "Things")
            data.items.find(({ id }) => id === KITE.id)!.attributes.trashed =
              "yes";
        },
      },
      async (world) => {
        const before = await describeWorld(world);
        const parts = await world.parts();
        const run = await parts.records.startRun({
          onlyProject: null,
          syncsStatus: true,
        });
        if (side === "NocoDB")
          world.interfere = async (stage, { path }) => {
            if (stage === "after" && path.includes("limit="))
              return Response.json({
                list: [],
                pageInfo: { totalRows: 1, isLastPage: true },
              });
          };
        const failed = runSync(
          parts,
          { onlyProject: null, syncsStatus: true },
          run,
        );
        await expect(failed).rejects.toThrow(
          new RegExp(
            `^${side} could not be read, so nothing was changed\\. [^\\n]+$`,
          ),
        );
        world.interfere = async () => {};
        expect(world.writes()).toBe(0);
        expect(await describeWorld(world)).toEqual(before);
      },
    );
  },
);

test("a run whose records can't be written stops before it changes anything", async () => {
  await withWorld(
    { projects: OTHERS, records: [LINKED_KITE] },
    async (world) => {
      const parts = await world.parts();
      const scope = { onlyProject: null, syncsStatus: true };
      const run = await parts.records.startRun(scope);
      const save = world.files.set.bind(world.files);
      world.files.set = (name, text) => {
        if (name === "journal.jsonl") throw new Error("The disk is full.");
        return save(name, text);
      };
      await expect(runSync(parts, scope, run)).rejects.toThrow(
        "its records could not be written",
      );
      expect(world.writes()).toBe(0);
    },
  );
});

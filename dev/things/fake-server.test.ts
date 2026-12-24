import { expect, test } from "bun:test";
import { AREAS } from "../scenarios/scenarios.ts";
import { buildFakeThingsData } from "./fake-data.ts";
import { findAllItems, type ThingsItem } from "../../src/things/items.ts";
import type { McpSession } from "../../src/things/mcp-session.ts";
import { withFakeServer } from "./test-support.ts";

const PROJECTS = buildFakeThingsData().items.filter(
  ({ type }) => type === "project",
);
const EVERY_STATUS = ["open", "completed", "canceled"];
const FIRST = PROJECTS[0]!;
const SECOND = PROJECTS[1]!;

function projectUpdate(id: string, attributes: object): object {
  return { type: "project", operation: "update", id, attributes };
}

function newProject(attributes: object): object {
  return { type: "project", operation: "create", attributes };
}

async function readProject(
  session: McpSession,
  id: string,
): Promise<ThingsItem> {
  const [project] = await findAllItems(session, {
    ids: [id],
    status: EVERY_STATUS,
  });
  return project!;
}

test("the handshake works and lists only the two tools", async () => {
  await withFakeServer({}, async ({ session }) => {
    const { tools } = await session.listTools();
    expect((tools as { name: string }[]).map(({ name }) => name)).toEqual([
      "FindItems",
      "CreateOrUpdateItems",
    ]);
  });
});

test("filters by type", async () => {
  await withFakeServer({}, async ({ session }) => {
    const areas = await findAllItems(session, { types: ["area"] });
    expect(areas.map(({ attributes }) => attributes.title)).toEqual([
      "Personal",
      "Authoring",
    ]);
  });
});

test.each([
  [
    undefined,
    (item: ThingsItem) =>
      !item.attributes.completed && !item.attributes.canceled,
  ],
  [["completed"], (item: ThingsItem) => Boolean(item.attributes.completed)],
  [
    ["completed", "canceled"],
    (item: ThingsItem) => "completion-date" in item.attributes,
  ],
])("filters by status %p", async (status, isWanted) => {
  await withFakeServer({}, async ({ session }) => {
    expect(await findAllItems(session, { types: ["project"], status })).toEqual(
      PROJECTS.filter(isWanted),
    );
  });
});

test("gives results in pages, with a cursor sent alone", async () => {
  await withFakeServer({ pageSize: 3 }, async ({ session }) => {
    const first = await session.callTool("FindItems", {
      types: ["project"],
      status: EVERY_STATUS,
    });
    expect(first.items).toEqual(PROJECTS.slice(0, 3));
    const second = await session.callTool("FindItems", {
      cursor: first.nextCursor,
    });
    expect(second.items).toEqual(PROJECTS.slice(3, 6));
    expect(
      await findAllItems(session, { types: ["project"], status: EVERY_STATUS }),
    ).toEqual(PROJECTS);
  });
});

test("refuses a cursor that is unknown or sent with other arguments", async () => {
  await withFakeServer({ pageSize: 3 }, async ({ session }) => {
    const { nextCursor } = await session.callTool("FindItems", {
      types: ["project"],
    });
    const calls = [
      { cursor: "bogus" },
      { cursor: nextCursor, types: ["area"] },
    ];
    for (const call of calls) {
      await expect(session.callTool("FindItems", call)).rejects.toThrow(
        "The cursor is invalid or has expired.",
      );
    }
  });
});

test.each([
  [{ foo: 1 }, `"foo" isn't allowed`],
  [{ title: "x" }, 'does not support the filter "title"'],
  [{ types: "project" }, '"types" must be an array'],
  [{ types: [] }, '"types" must have at least 1 item'],
  [{ status: ["nope"] }, '"status[0]" must be one of'],
  [{ ids: [1] }, '"ids[0]" must be a string'],
])("refuses the search %p", async (args, message) => {
  await withFakeServer({}, async ({ session }) => {
    await expect(session.callTool("FindItems", args)).rejects.toThrow(message);
  });
});

test("a later read shows replaced and added tags", async () => {
  await withFakeServer({}, async ({ session }) => {
    const items = [
      projectUpdate(FIRST.id, { tags: ["on deck"] }),
      projectUpdate(SECOND.id, { "add-tags": ["Outdoors"] }),
    ];
    await session.callTool("CreateOrUpdateItems", { items });
    expect((await readProject(session, FIRST.id)).attributes.tags).toEqual([
      "On Deck",
    ]);
    expect((await readProject(session, SECOND.id)).attributes.tags).toEqual([
      "On Deck",
      "Outdoors",
    ]);
  });
});

test("a later read shows replaced and appended notes", async () => {
  const notes = 'New plan: "oak", not cedar.\n\n🌳 Ask first.';
  await withFakeServer({}, async ({ session }) => {
    const items = [
      projectUpdate(FIRST.id, { notes }),
      projectUpdate(SECOND.id, { "append-notes": "One more chapter." }),
    ];
    await session.callTool("CreateOrUpdateItems", { items });
    const first = await readProject(session, FIRST.id);
    const second = await readProject(session, SECOND.id);
    expect(first.attributes).toEqual({ ...FIRST.attributes, notes });
    expect(second.attributes).toEqual({
      ...SECOND.attributes,
      notes: `${String(SECOND.attributes.notes)}\nOne more chapter.`,
    });
  });
});

test("empty notes leave the field out, and can be appended to", async () => {
  await withFakeServer({}, async ({ session }) => {
    const change = (attributes: object) =>
      session.callTool("CreateOrUpdateItems", {
        items: [projectUpdate(FIRST.id, attributes)],
      });
    await change({ notes: "" });
    expect(await readProject(session, FIRST.id)).not.toHaveProperty(
      "attributes.notes",
    );
    await change({ "append-notes": "A fresh start." });
    expect((await readProject(session, FIRST.id)).attributes.notes).toBe(
      "A fresh start.",
    );
  });
});

test("an unknown tag also undoes note changes in the same call", async () => {
  await withFakeServer({}, async ({ session }) => {
    const items = [
      projectUpdate(FIRST.id, { notes: "Lost" }),
      projectUpdate(SECOND.id, { notes: "Lost", tags: ["No such tag"] }),
    ];
    await expect(
      session.callTool("CreateOrUpdateItems", { items }),
    ).rejects.toThrow("No such tag");
    expect(await readProject(session, FIRST.id)).toEqual(FIRST);
    expect(await readProject(session, SECOND.id)).toEqual(SECOND);
  });
});

test("a later read shows a created project under a new id", async () => {
  await withFakeServer({}, async ({ session }) => {
    const attributes = {
      title: "Carve a chess set",
      notes: "Start with the pawns.",
      "area-id": AREAS.Personal,
      tags: ["Backlog"],
      when: "someday",
    };
    const result = await session.callTool("CreateOrUpdateItems", {
      items: [{ ...newProject(attributes), id: "my-own-id" }],
    });
    const [created] = result.items as ThingsItem[];
    expect(created!.id).toMatch(/^[1-9A-HJ-NP-Za-km-z]{22}$/);
    expect(result.assignedIDs).toEqual({ "my-own-id": created!.id });
    expect(created!.attributes).toMatchObject(attributes);
    expect(await readProject(session, created!.id)).toEqual(created!);
    const open = await findAllItems(session, { types: ["project"] });
    expect(open.filter(({ id }) => id === created!.id)).toHaveLength(1);
  });
});

test("a project created with only a title goes to Anytime", async () => {
  await withFakeServer({}, async ({ session }) => {
    const result = await session.callTool("CreateOrUpdateItems", {
      items: [{ type: "project", attributes: { title: "Carve a spoon" } }],
    });
    expect(result).not.toHaveProperty("assignedIDs");
    const [{ attributes }] = result.items as [ThingsItem];
    expect(attributes.when).toBe("anytime");
    for (const name of ["notes", "tags", "area-id"])
      expect(attributes).not.toHaveProperty(name);
  });
});

test("a refused or dry-run call creates nothing", async () => {
  await withFakeServer({}, async ({ session }) => {
    const good = newProject({ title: "Carve a chess set" });
    const bad = newProject({ title: "Carve a spoon", tags: ["No such tag"] });
    await expect(
      session.callTool("CreateOrUpdateItems", { items: [good, bad] }),
    ).rejects.toThrow("No such tag");
    await session.callTool("CreateOrUpdateItems", {
      items: [good],
      dryRun: true,
    });
    const projects = await findAllItems(session, {
      types: ["project"],
      status: EVERY_STATUS,
    });
    expect(projects).toEqual(PROJECTS);
  });
});

test("removing every tag leaves the field out", async () => {
  await withFakeServer({}, async ({ session }) => {
    await session.callTool("CreateOrUpdateItems", {
      items: [projectUpdate(FIRST.id, { tags: [] })],
    });
    expect(await readProject(session, FIRST.id)).not.toHaveProperty(
      "attributes.tags",
    );
  });
});

test("an unknown tag refuses the whole call", async () => {
  await withFakeServer({}, async ({ session }) => {
    const items = [
      projectUpdate(FIRST.id, { tags: [] }),
      projectUpdate(SECOND.id, { tags: ["No such tag"] }),
    ];
    await expect(
      session.callTool("CreateOrUpdateItems", { items }),
    ).rejects.toThrow("No such tag");
    expect(await readProject(session, FIRST.id)).toEqual(FIRST);
    expect(await readProject(session, SECOND.id)).toEqual(SECOND);
  });
});

test("a dry run changes nothing", async () => {
  await withFakeServer({}, async ({ session }) => {
    const items = [projectUpdate(FIRST.id, { tags: [] })];
    expect(
      await session.callTool("CreateOrUpdateItems", { items, dryRun: true }),
    ).toHaveProperty("dryRun", true);
    expect(await readProject(session, FIRST.id)).toEqual(FIRST);
  });
});

test.each([
  [{}, '"items" must be an array'],
  [{ items: [] }, '"items" must have at least 1 item'],
  [{ items: [projectUpdate(FIRST.id, {})], other: 1 }, `"other" isn't allowed`],
  [
    { items: [projectUpdate(FIRST.id, {})], dryRun: "yes" },
    '"dryRun" must be a boolean',
  ],
  [
    { items: [{ type: "to-do", attributes: { title: "New" } }] },
    "only supports projects",
  ],
  [
    { items: [{ type: "area", attributes: { title: "New" } }] },
    "only supports projects",
  ],
  [
    { items: [{ type: "project", operation: "delete", id: FIRST.id }] },
    '"items[0].operation" must be one of',
  ],
  [{ items: [newProject({})] }, '"items[0].attributes.title" is required'],
  [{ items: [newProject({ title: "Two\nlines" })] }, "must be one line"],
  [{ items: [newProject({ title: "x", when: "soon" })] }, "attributes.when"],
  [
    { items: [newProject({ title: "x", "area-id": "nowhere" })] },
    "no area with the ID nowhere",
  ],
  [{ items: [newProject({ title: "x", tags: ["Nope"] })] }, "no tag titled"],
  [
    { items: [newProject({ title: "x", deadline: "2027-01-01" })] },
    "to create a project, the fake server only supports title",
  ],
  [
    { items: [{ type: "project", operation: "update", attributes: {} }] },
    '"items[0].id" is required',
  ],
  [
    { items: [{ type: "project", operation: "update", id: FIRST.id }] },
    '"items[0].attributes" is required',
  ],
  [
    { items: [projectUpdate(FIRST.id, { title: "New" })] },
    "to update a project, the fake server only supports tags",
  ],
  [
    { items: [projectUpdate(FIRST.id, { tags: "Backlog" })] },
    "must be an array",
  ],
  [{ items: [projectUpdate(FIRST.id, { notes: 5 })] }, "must be a string"],
  [
    {
      items: [projectUpdate(FIRST.id, { "append-notes": "x".repeat(75_001) })],
    },
    "at most 75000 characters",
  ],
  [
    { items: [projectUpdate(FIRST.id, { "prepend-notes": "x" })] },
    "to update a project, the fake server only supports tags",
  ],
  [
    { items: [projectUpdate("nowhere", { tags: [] })] },
    "no project with the ID nowhere",
  ],
])("refuses the change %#", async (args, message) => {
  await withFakeServer({}, async ({ session }) => {
    await expect(session.callTool("CreateOrUpdateItems", args)).rejects.toThrow(
      message,
    );
  });
});

test("refuses every other tool", async () => {
  await withFakeServer({}, async ({ session }) => {
    await expect(
      session.callTool("DeleteItems", { ids: [FIRST.id] }),
    ).rejects.toThrow("Unknown tool: DeleteItems");
    await expect(session.callTool("GetListContents", {})).rejects.toThrow(
      "Unknown tool: GetListContents",
    );
  });
});

test("each test gets its own copy of the data", async () => {
  await withFakeServer({}, async (one) => {
    await withFakeServer({}, async (other) => {
      await one.session.callTool("CreateOrUpdateItems", {
        items: [projectUpdate(FIRST.id, { tags: [] })],
      });
      expect(await readProject(other.session, FIRST.id)).toEqual(FIRST);
    });
  });
});

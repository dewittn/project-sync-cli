import { expect, test } from "bun:test";
import {
  AREAS,
  SCENARIOS,
  THINGS_CASES,
} from "../../dev/scenarios/scenarios.ts";
import {
  type FakeThings,
  withFakeThings,
} from "../../dev/things/test-support.ts";
import { answeringServer } from "../../dev/things/test-support.ts";
import { NEW_PROJECT_ID } from "./allowed-calls.ts";
import type { NewProject, WriteResult } from "./project-writer.ts";
import type { OpenProject } from "./projects.ts";
import { Things } from "./things.ts";

const STATUSES = ["Backlog", "On Deck", "2) Stones", "On Hold"];
const EXACT = SCENARIOS[0]!.things[0]!.id;
const RENAMED = SCENARIOS[1]!.things[0]!.id;
const idOfCase = (name: string) =>
  THINGS_CASES.find((entry) => entry.name === name)!.project.id;
const TWO_TAGS = idOfCase("two status tags");
const NEW: NewProject = {
  title: 'Carve a "chess" set | oak',
  notes: "Start with the pawns.\n\n- one\n🪵 two",
  area: "Personal",
  list: "someday",
  status: "Backlog",
};

async function changesIn({ received }: FakeThings): Promise<unknown[]> {
  return (await received())
    .filter(({ name }) => name === "CreateOrUpdateItems")
    .map((call) => (call.arguments as { items: unknown[] }).items);
}

async function projectOf(
  { things }: FakeThings,
  id: string,
): Promise<OpenProject> {
  const { open } = await things.readProjects();
  return open.find((project) => project.id === id)!;
}

function messageOf(result: WriteResult): string {
  return result.ok ? "it was written" : result.failure.message;
}

test("a wrong status tag is replaced in one call and the others stay", async () => {
  await withFakeThings({}, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const result = await fake.things.setStatusTag(project, "On Deck", STATUSES);
    expect(result).toEqual({
      ok: true,
      id: EXACT,
      alsoChanged: [],
      notes: project.notes,
      shownAfterMs: expect.any(Number),
    });
    expect((await projectOf(fake, EXACT)).tags.toSorted()).toEqual([
      "On Deck",
      "Outdoors",
    ]);
    expect(await changesIn(fake)).toEqual([
      [
        {
          type: "project",
          operation: "update",
          id: EXACT,
          attributes: { tags: ["Outdoors", "On Deck"] },
        },
      ],
    ]);
  });
});

test("a project with two status tags ends with the right one", async () => {
  await withFakeThings({}, async (fake) => {
    const project = await projectOf(fake, TWO_TAGS);
    await fake.things.setStatusTag(project, "2) Stones", STATUSES);
    expect((await projectOf(fake, TWO_TAGS)).tags).toEqual(["2) Stones"]);
    expect(await changesIn(fake)).toHaveLength(1);
  });
});

test("nothing at all is sent when the tag is right", async () => {
  await withFakeThings({}, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const before = await fake.received();
    expect(
      await fake.things.setStatusTag(project, "backlog", STATUSES),
    ).toEqual({ ok: true, id: EXACT, alsoChanged: [] });
    expect(await fake.received()).toEqual(before);
  });
});

test("a tag added since the read is kept", async () => {
  await withFakeThings({}, async (fake) => {
    const project = { ...(await projectOf(fake, EXACT)), tags: ["Backlog"] };
    await fake.things.setStatusTag(project, "On Deck", STATUSES);
    expect((await projectOf(fake, EXACT)).tags).toContain("Outdoors");
  });
});

test("one refused write leaves the other two set and is the one failure", async () => {
  await withFakeThings({}, async (fake) => {
    const results: WriteResult[] = [];
    for (const [id, status] of [
      [EXACT, "On Deck"],
      [RENAMED, "On Hold"],
      [TWO_TAGS, "Backlog"],
    ] as const)
      results.push(
        await fake.things.setStatusTag(
          await projectOf(fake, id),
          status,
          STATUSES,
        ),
      );
    expect(results.map(({ ok }) => ok)).toEqual([true, false, true]);
    expect(messageOf(results[1]!)).toMatch(
      /"Write the lighthouse field guide".*no tag titled "On Hold".*This was not written\./,
    );
    expect(results[1]).toMatchObject({
      failure: { written: "no", id: RENAMED, details: { project: RENAMED } },
    });
    expect((await projectOf(fake, EXACT)).tags).toContain("On Deck");
    expect((await projectOf(fake, RENAMED)).tags).toEqual(["On Deck"]);
    expect((await projectOf(fake, TWO_TAGS)).tags).toEqual(["Backlog"]);
    const changes = await changesIn(fake);
    expect(changes.map((items) => (items as unknown[]).length)).toEqual([
      1, 1, 1,
    ]);
  });
});

test("a change that shows late is confirmed, and one that never shows is a failure", async () => {
  for (const [staleReads, ok] of [
    [2, true],
    [3, false],
  ] as const)
    await withFakeThings({ faults: { staleReads } }, async (fake) => {
      const result = await fake.things.setStatusTag(
        await projectOf(fake, EXACT),
        "On Deck",
        STATUSES,
      );
      expect(result.ok).toBe(ok);
      if (!ok) {
        expect(messageOf(result)).toContain("does not show");
        expect(result).toMatchObject({ failure: { written: "maybe" } });
      }
    });
});

test("a write without an answer is judged by what is read back", async () => {
  const silent = { silentOn: "CreateOrUpdateItems" };
  await withFakeThings({ faults: silent, timeoutMs: 400 }, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const tag = await fake.things.setStatusTag(project, "On Deck", STATUSES);
    expect(tag.ok).toBe(true);
    const created = await fake.things.createProject(NEW);
    expect(created).toMatchObject({ failure: { written: "maybe" } });
    expect(messageOf(created)).toContain("did not answer CreateOrUpdateItems");
    expect(messageOf(created)).toContain("may have been written all the same");
  });
});

test.each([
  ["gone", "nowhere", "no longer there"],
  ["trashed", idOfCase("trashed"), "in the Trash"],
  ["repeating", idOfCase("repeating"), "repeats"],
])("a project that is %s by now is not written to", async (_, id, message) => {
  await withFakeThings({}, async (fake) => {
    const project = { id, title: "Old", notes: "", tags: [] };
    const results = [
      await fake.things.setStatusTag(project, "Backlog", STATUSES),
      await fake.things.writeNote(project, "New"),
    ];
    for (const result of results) expect(messageOf(result)).toContain(message);
    expect(await changesIn(fake)).toEqual([]);
  });
});

test.each([
  'Several\nlines | and, "marks"\n\n- list\n🪁 [a](https://example.com)\n',
  "",
])("the note %j is written alone and confirmed", async (text) => {
  await withFakeThings({}, async (fake) => {
    const project = await projectOf(fake, EXACT);
    expect((await fake.things.writeNote(project, text)).ok).toBe(true);
    expect(await projectOf(fake, EXACT)).toEqual({ ...project, notes: text });
    expect(await changesIn(fake)).toEqual([
      [
        {
          type: "project",
          operation: "update",
          id: EXACT,
          attributes: { notes: text },
        },
      ],
    ]);
  });
});

test("a note that changed since the read is not overwritten", async () => {
  await withFakeThings({}, async (fake) => {
    const project = await projectOf(fake, EXACT);
    await fake.things.writeNote(project, "Typed by hand.");
    const result = await fake.things.writeNote(project, "From the sync.");
    expect(messageOf(result)).toMatch(
      /has changed since.*This was not written/,
    );
    expect((await projectOf(fake, EXACT)).notes).toBe("Typed by hand.");
    expect(await changesIn(fake)).toHaveLength(1);
  });
});

test("a note that is right already is not written", async () => {
  await withFakeThings({}, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const result = await fake.things.writeNote(project, project.notes);
    expect(result).toEqual({
      ok: true,
      id: EXACT,
      alsoChanged: [],
      notes: project.notes,
    });
    expect(await changesIn(fake)).toEqual([]);
  });
});

test("a note that reads back differently is a failure that says it was written", async () => {
  await withFakeThings({ faults: { trimsNotes: true } }, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const result = await fake.things.writeNote(project, "New \n");
    expect(messageOf(result)).toContain("reads back differently");
    expect(result).toMatchObject({ failure: { written: "yes" } });
  });
});

test("a new project is created in one call and returned once it reads back", async () => {
  await withFakeThings({}, async (fake) => {
    const result = await fake.things.createProject(NEW);
    const { title, notes, area, status } = NEW;
    expect(result.ok).toBe(true);
    const id = result.ok ? result.id : "";
    expect(await projectOf(fake, id)).toEqual({
      id,
      title,
      notes,
      area,
      tags: [status!],
    });
    expect(await changesIn(fake)).toEqual([
      [
        {
          type: "project",
          operation: "create",
          id: NEW_PROJECT_ID,
          attributes: {
            title,
            notes,
            "area-id": AREAS.Personal,
            when: "someday",
            tags: [status],
          },
        },
      ],
    ]);
  });
});

test("a new project may have no area and no note", async () => {
  await withFakeThings({}, async (fake) => {
    const result = await fake.things.createProject({
      ...NEW,
      notes: "",
      area: null,
      list: "anytime",
    });
    expect(result.ok).toBe(true);
  });
});

test.each<[Partial<NewProject>, string]>([
  [{ status: "On Hold" }, 'no tag titled "On Hold"'],
  [{ area: "Garden" }, 'is no area named "Garden"'],
  [{ title: "Two\nlines" }, "one line"],
  [{ title: " " }, 'the field "title"'],
])("a creation with %j creates nothing and says why", async (part, message) => {
  await withFakeThings({}, async (fake) => {
    const before = await fake.items();
    const result = await fake.things.createProject({ ...NEW, ...part });
    expect(messageOf(result)).toContain(message);
    expect(result).toMatchObject({ failure: { written: "no" } });
    expect(await fake.items()).toEqual(before);
  });
});

test("two areas with one name stop the creation", async () => {
  const change = (data: { items: { type: string; attributes: object }[] }) =>
    data.items
      .filter(({ type }) => type === "area")
      .forEach(({ attributes }) =>
        Object.assign(attributes, { title: "Personal" }),
      );
  await withFakeThings({ change }, async (fake) => {
    expect(messageOf(await fake.things.createProject(NEW))).toContain(
      'more than one area named "Personal"',
    );
    expect(await changesIn(fake)).toEqual([]);
  });
});

test.each([
  ["notes", "note"],
  ["area-id", "area"],
  ["when", "list"],
  ["tags", "status tag"],
])(
  "a new project that reads back without its %s is a failure with its id",
  async (field, name) => {
    await withFakeThings(
      { faults: { ignoredFields: [field] } },
      async (fake) => {
        const result = await fake.things.createProject(NEW);
        expect(messageOf(result)).toContain(`with a different ${name}.`);
        expect(result).toMatchObject({ failure: { written: "yes" } });
        const id = result.ok ? "" : result.failure.id;
        expect(await projectOf(fake, id!)).toMatchObject({ title: NEW.title });
      },
    );
  },
);

test.each<[string, Record<string, unknown>]>([
  ["title", { title: "Another title" }],
  ["state", { completed: true, "completion-date": "2026-05-04T15:30:00Z" }],
  ["state", { trashed: true }],
])(
  "a new project with a different %s is a failure",
  async (name, overrides) => {
    await withFakeThings({ faults: { overrides } }, async ({ things }) => {
      const result = await things.createProject(NEW);
      expect(messageOf(result)).toContain(`with a different ${name}.`);
    });
  },
);

test.each([
  ["listed first", { extraIds: [EXACT] }],
  ["listed last", { extraIds: [EXACT], reversesItems: true }],
])("a new project is recognised with another one %s", async (_, faults) => {
  await withFakeThings({ faults }, async (fake) => {
    const announced: string[] = [];
    const before = await projectOf(fake, EXACT);
    const result = await fake.things.createProject(NEW, {
      onCreated: (id) => void announced.push(id),
    });
    expect(result).toMatchObject({ ok: true, id: announced[0] });
    expect(announced).not.toContain(EXACT);
    expect(await projectOf(fake, announced[0]!)).toMatchObject({
      title: NEW.title,
    });
    expect(await projectOf(fake, EXACT)).toEqual(before);
  });
});

test.each([
  ["of an existing project", { [NEW_PROJECT_ID]: EXACT }, "was there before"],
  ["of a trashed project", { [NEW_PROJECT_ID]: idOfCase("trashed") }, "before"],
  ["that is missing", {}, "does not say which id"],
])(
  "a creation answered with an id %s gives no id",
  async (_, assignedIDs, message) => {
    const faults = { answer: { assignedIDs } };
    await withFakeThings({ faults }, async ({ things }) => {
      const announced: string[] = [];
      const result = await things.createProject(NEW, {
        onCreated: (id) => void announced.push(id),
      });
      expect(messageOf(result)).toContain(message);
      expect(result).toMatchObject({
        failure: { written: "maybe", id: undefined },
      });
      expect(announced).toBeEmpty();
    });
  },
);

test("the id of a new project is announced before it is confirmed", async () => {
  const faults = { ignoredFields: ["notes"] };
  await withFakeThings({ faults }, async (fake) => {
    const announced: string[] = [];
    const result = await fake.things.createProject(NEW, {
      onCreated: (id) => void announced.push(id),
    });
    expect(result).toMatchObject({ ok: false, failure: { id: announced[0] } });
  });
});

test("an internal error leaves open whether it was written", async () => {
  const faults = { failsAfter: "CreateOrUpdateItems" };
  await withFakeThings({ faults }, async (fake) => {
    const created = await fake.things.createProject(NEW);
    expect(created).toMatchObject({ failure: { written: "maybe" } });
    const project = await projectOf(fake, EXACT);
    const note = await fake.things.writeNote(project, "New.");
    expect(note.ok).toBe(true);
  });
});

test("after an unclear answer, another text in the note may be the owner's", async () => {
  const faults = {
    failsAfter: "CreateOrUpdateItems",
    overrides: { notes: "Typed by hand." },
  };
  await withFakeThings({ faults }, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const result = await fake.things.writeNote(project, "New.");
    expect(result).toMatchObject({ failure: { written: "maybe" } });
    expect(messageOf(result)).toContain("may have been written all the same");
  });
});

test.each<[string, Record<string, unknown>, string]>([
  ["effects", { effects: [{ type: "to-do", id: "other" }] }, "to-do other"],
  ["effects of another form", { effects: "many" }, "unknown item"],
  ["more effects", { moreEffects: { update: { "to-do": 3 } } }, "more that"],
])(
  "a confirmed write with %s is a success that names them",
  async (_, answer, names) => {
    await withFakeThings({ faults: { answer } }, async (fake) => {
      const project = await projectOf(fake, EXACT);
      const results = [
        await fake.things.setStatusTag(project, "On Deck", STATUSES),
        await fake.things.writeNote(project, "New."),
        await fake.things.createProject(NEW),
      ];
      for (const result of results)
        expect(result).toMatchObject({
          ok: true,
          id: expect.any(String),
          alsoChanged: [expect.stringContaining(names)],
        });
    });
  },
);

test("no effects, or only on the project itself, are no failure", async () => {
  for (const effects of [[], [{ type: "project", id: EXACT }]])
    await withFakeThings({ faults: { answer: { effects } } }, async (fake) => {
      const project = await projectOf(fake, EXACT);
      expect(await fake.things.writeNote(project, "New.")).toMatchObject({
        ok: true,
        alsoChanged: [],
      });
    });
});

test("a read that answers with another project stops the write", async () => {
  const other = { type: "project", id: "b", attributes: { title: "Other" } };
  const fake = answeringServer({ structuredContent: { items: [other] } });
  const things = await Things.open({ isTrial: false, fake, timeoutMs: 400 });
  try {
    const result = await things.writeNote(
      { id: "a", title: "Mine", notes: "" },
      "New.",
    );
    expect(messageOf(result)).toMatch(
      /returned the project b when asked for a\. This was not written/,
    );
  } finally {
    await things.close();
  }
});

test("a write that reads back wrong and changed another item is a failure that names it", async () => {
  const faults = {
    trimsNotes: true,
    answer: { effects: [{ type: "to-do", id: "other" }] },
  };
  await withFakeThings({ faults }, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const result = await fake.things.writeNote(project, "New. ");
    expect(result).toMatchObject({ failure: { written: "yes" } });
    expect(messageOf(result)).toMatch(/reads back differently.*to-do other/);
  });
});

test("the values in Things right before a change are handed over before it is sent", async () => {
  await withFakeThings({}, async (fake) => {
    const project = { ...(await projectOf(fake, EXACT)), tags: ["Backlog"] };
    const seen: unknown[] = [];
    const note = async (old: unknown, next: unknown) => {
      seen.push([old, next, (await changesIn(fake)).length]);
    };
    await fake.things.setStatusTag(project, "On Deck", STATUSES, note);
    await fake.things.writeNote(project, "New text.", note);
    expect(seen).toEqual([
      [["Backlog", "Outdoors"], ["Outdoors", "On Deck"], 0],
      [project.notes, "New text.", 1],
    ]);
  });
});

test("nothing is sent when handing over the old values fails", async () => {
  await withFakeThings({}, async (fake) => {
    const project = await projectOf(fake, EXACT);
    const full = () => Promise.reject(new Error("the disk is full"));
    for (const write of [
      () => fake.things.setStatusTag(project, "On Deck", STATUSES, full),
      () => fake.things.writeNote(project, "New text.", full),
      () => fake.things.createProject(NEW, { beforeWrite: full }),
    ])
      await expect(write()).rejects.toThrow("the disk is full");
    expect(await changesIn(fake)).toEqual([]);
  });
});

test.each(["completed", "canceled", "repeating", "trashed"])(
  "a project that is %s is not changed",
  async (name) => {
    await withFakeThings({}, async (fake) => {
      const project = { id: idOfCase(name), title: name, notes: "", tags: [] };
      const result = await fake.things.setStatusTag(
        project,
        "On Deck",
        STATUSES,
      );
      expect(result).toMatchObject({ ok: false, failure: { written: "no" } });
      expect(await changesIn(fake)).toEqual([]);
    });
  },
);

test("the projects created since a moment are found, whatever their state", async () => {
  await withFakeThings({}, async ({ things }) => {
    const start = new Date(Date.now() - 2_000);
    expect(await things.readCreatedSince(start)).toEqual([]);
    await things.createProject(NEW);
    expect(await things.readCreatedSince(start)).toMatchObject([
      { title: NEW.title, area: NEW.area },
    ]);
    const all = await things.readCreatedSince(new Date(0));
    expect(all.map(({ id }) => id)).toContain(idOfCase("completed"));
  });
});

test("while the trial is on, every kind of change is refused and nothing is sent", async () => {
  await withFakeThings({ isTrial: true }, async (fake) => {
    const { things } = fake;
    const project = await projectOf(fake, EXACT);
    const refused = [
      await things.setStatusTag(project, "On Deck", STATUSES),
      await things.writeNote(project, "Another note."),
      await things.createProject(NEW),
    ];
    for (const result of refused) {
      expect(messageOf(result)).toContain("the trial is on");
      expect(result).toMatchObject({ ok: false, failure: { written: "no" } });
    }
    expect(await changesIn(fake)).toEqual([]);
    expect(await projectOf(fake, EXACT)).toEqual(project);
  });
});

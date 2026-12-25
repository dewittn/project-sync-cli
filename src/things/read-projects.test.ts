import { afterEach, expect, test } from "bun:test";
import type { FakeThingsData } from "../../dev/things/fake-data.ts";
import {
  answeringServer,
  itemOfCase,
  withFakeThings,
} from "../../dev/things/test-support.ts";
import {
  AREAS,
  listedProjects,
  type ThingsProject,
} from "../../dev/scenarios/scenarios.ts";
import type { ThingsProjects } from "./projects.ts";
import { Things } from "./things.ts";

const TIME_ZONE = process.env.TZ;

afterEach(() => {
  if (TIME_ZONE === undefined) delete process.env.TZ;
  else process.env.TZ = TIME_ZONE;
});

function expectedProjects(): ThingsProjects {
  const listed = listedProjects();
  const isSetAside = ({ repeats, trashed }: ThingsProject) =>
    repeats || trashed;
  const used = listed.filter((project) => !isSetAside(project));
  const fields = (project: ThingsProject) => ({
    id: project.id,
    title: project.title,
    notes: project.notes ?? "",
    area: project.area ?? null,
    tags: project.tags ?? [],
  });
  return {
    open: used.filter(({ status }) => status === "open").map(fields),
    closed: used
      .filter(({ status }) => status !== "open")
      .map((project) => ({
        ...fields(project),
        state: project.status as "completed" | "canceled",
        closedOn: project.completionDate!.slice(0, 10),
      })),
    setAside: listed.filter(isSetAside).map(({ id, title, trashed }) => ({
      id,
      title,
      reason: trashed ? "trashed" : "repeating",
    })),
    areas: Object.keys(AREAS),
  };
}

async function readWith(
  change: (data: FakeThingsData) => void,
  pageSize?: number,
): Promise<ThingsProjects> {
  let read: ThingsProjects | undefined;
  await withFakeThings({ change, pageSize }, async ({ things }) => {
    read = await things.readProjects();
  });
  return read!;
}

test.each([1, 2, 50])(
  "reads every listed project with every field, in pages of %i",
  async (pageSize) => {
    process.env.TZ = "UTC";
    const read = await readWith(() => {}, pageSize);
    expect(read).toEqual(expectedProjects());
    expect(read.open).toHaveLength(9);
    expect(read.closed).toHaveLength(2);
    expect(read.setAside).toHaveLength(2);
  },
);

test("the order of an answer changes nothing but the order", async () => {
  process.env.TZ = "UTC";
  const read = await readWith((data) => {
    data.faults = { reversesItems: true };
  }, 2);
  const { open, closed, setAside, areas } = expectedProjects();
  expect(read).toEqual({
    open: open.toReversed(),
    closed: closed.toReversed(),
    setAside: setAside.toReversed(),
    areas: areas.toReversed(),
  });
});

test("an area without projects is among the areas", async () => {
  const { areas, open, closed } = await readWith((data) => {
    data.items.push({
      type: "area",
      id: "Ar3aEmptyxYzQwErTyUpAs",
      attributes: { title: "Garden | shed, 🌱" },
    });
  }, 1);
  expect(areas).toEqual(["Personal", "Authoring", "Garden | shed, 🌱"]);
  expect([...open, ...closed].map(({ area }) => area)).not.toContain(
    "Garden | shed, 🌱",
  );
});

test("text comes back exactly", async () => {
  const title = `a | b, "c" 'd' \\ \u2028 👩‍👩‍👧 é e\u0301 <&>`;
  const notes = `\n  one\r\n\ttwo |\n\n- "three"\n🪁\u0000 `;
  const { open } = await readWith((data) =>
    Object.assign(itemOfCase(data, "in Someday").attributes, { title, notes }),
  );
  expect(open.find((project) => project.title === title)?.notes).toBe(notes);
});

test("a closing time becomes the calendar date on this Mac", async () => {
  const closedOnIn = async (zone: string) => {
    process.env.TZ = zone;
    const { closed } = await readWith((data) => {
      itemOfCase(data, "completed").attributes["completion-date"] =
        "2026-05-04T23:30:00.5Z";
    });
    return closed.find(({ state }) => state === "completed")!.closedOn;
  };
  expect(await closedOnIn("Pacific/Auckland")).toBe("2026-05-05");
  expect(await closedOnIn("America/Los_Angeles")).toBe("2026-05-04");
});

test("projects without a title are returned with an empty one, and the rest too", async () => {
  process.env.TZ = "UTC";
  const untitled = ["no area", "completed", "canceled", "repeating", "trashed"];
  const ids: string[] = [];
  const read = await readWith((data) => {
    for (const name of untitled) {
      const { id, attributes } = itemOfCase(data, name);
      delete attributes.title;
      ids.push(id);
    }
  });
  const expected = expectedProjects();
  for (const project of [
    ...expected.open,
    ...expected.closed,
    ...expected.setAside,
  ])
    if (ids.includes(project.id)) project.title = "";
  expect(read).toEqual(expected);
});

test("a closed project that is trashed or repeats is set aside", async () => {
  const { closed, setAside } = await readWith((data) => {
    itemOfCase(data, "completed").attributes.trashed = true;
    itemOfCase(data, "canceled").attributes.repeat = { every: 1, unit: "day" };
  });
  expect(closed).toBeEmpty();
  expect(setAside.map(({ reason }) => reason).toSorted()).toEqual([
    "repeating",
    "repeating",
    "trashed",
    "trashed",
  ]);
});

test.each<[string, string, unknown, string]>([
  ["completed", "completion-date", undefined, 'field "completion-date"'],
  ["completed", "completed", undefined, 'field "completed" or "canceled"'],
  ["completed", "completion-date", "yesterday", 'field "completion-date"'],
  ["completed", "completion-date", "2026-02-30T10:00:00Z", "completion-date"],
  ["completed", "completion-date", "2026-02-03", "completion-date"],
  ["no area", "tags", "Backlog", 'field "tags"'],
  ["no area", "notes", 5, 'field "notes"'],
  ["no area", "trashed", "yes", 'field "trashed"'],
  ["repeating", "repeat", true, 'field "repeat"'],
  ["in Someday", "area-id", "nowhere", 'The "area-id" of the project'],
])(
  "a project %s with %s %p stops the read",
  async (name, field, value, message) => {
    const read = readWith((data) => {
      itemOfCase(data, name).attributes[field] = value;
    });
    await expect(read).rejects.toThrow(message);
  },
);

test.each(["title", "notes", "tags", "area-id"])(
  "the read stops and names %s when no project has it",
  async (field) => {
    const read = readWith((data) =>
      data.items
        .filter(({ type }) => type === "project")
        .forEach(({ attributes }) => delete attributes[field]),
    );
    await expect(read).rejects.toThrow(`has the field "${field}"`);
  },
);

test("a renamed Trash mark stops the read, and a new field alone does not", async () => {
  const rename = readWith((data) => {
    const { attributes } = itemOfCase(data, "trashed");
    delete attributes.trashed;
    attributes["in-trash"] = true;
  });
  await expect(rename).rejects.toThrow(/"trashed".*"in-trash"/);
  const { open } = await readWith((data) => {
    itemOfCase(data, "no area").attributes.color = "blue";
  });
  expect(open).toHaveLength(9);
});

const PROJECT = { type: "project", id: "a", attributes: { title: "x" } };

test.each<[string, unknown[], string]>([
  ["no items", [{}], '"items"'],
  ["no type", [{ items: [{ id: "a" }] }], '"type"'],
  ["no id", [{ items: [{ ...PROJECT, id: "" }] }], '"id"'],
  ["no attributes", [{ items: [{ type: "project", id: "a" }] }], "attributes"],
  ["another type", [{ items: [{ ...PROJECT, type: "to-do" }] }], "to-do"],
  ["a project twice", [{ items: [PROJECT, PROJECT] }], "twice"],
  [
    "a cursor that repeats",
    [
      { items: [], nextCursor: "1" },
      { items: [], nextCursor: "1" },
    ],
    '"nextCursor"',
  ],
  ["a cursor that is not text", [{ items: [], nextCursor: 5 }], "nextCursor"],
  ["nothing at all", [{ items: [] }], '"title"'],
])("an answer with %s stops the read", async (_, answers, message) => {
  const results = [{ items: [] }, ...answers].map((structuredContent) => ({
    structuredContent,
  }));
  const things = await Things.open({
    isTrial: false,
    fake: answeringServer(...results),
  });
  try {
    await expect(things.readProjects()).rejects.toThrow(message);
  } finally {
    await things.close();
  }
});

test("a server that stops between two pages gives no partial list", async () => {
  const fake = answeringServer(
    { structuredContent: { items: [] } },
    { structuredContent: { items: [PROJECT], nextCursor: "1" } },
  );
  fake.args.push("exit:gone");
  const things = await Things.open({ isTrial: false, fake });
  try {
    await expect(things.readProjects()).rejects.toThrow("gone");
  } finally {
    await things.close();
  }
});

const TEMPLATE_ID = "RndTempLateqWeRtYuPaS1";
const CREATED = "2026-04-01T06:00:00Z";
const ROUND = { of: TEMPLATE_ID, createdAt: "2026-04-01T06:00:00.000Z" };

test("A round of a repeating project: it is in the open or the closed list, or apart when trashed, with the id of the repeating project and the time it was created", async () => {
  const cases = ["in Someday", "completed", "trashed"];
  const { open, closed, setAside } = await readWith((data) => {
    for (const name of cases)
      Object.assign(itemOfCase(data, name).attributes, {
        "repeating-id": TEMPLATE_ID,
        "creation-date": CREATED,
      });
  });
  for (const list of [open, closed, setAside])
    expect(list.filter(({ round }) => round)).toMatchObject([{ round: ROUND }]);
});

test("a repeating project is no round, and neither is a project with an empty repeating-id", async () => {
  const { open, setAside } = await readWith((data) => {
    itemOfCase(data, "repeating").attributes["repeating-id"] = TEMPLATE_ID;
    itemOfCase(data, "in Someday").attributes["repeating-id"] = "";
  });
  for (const one of [...open, ...setAside])
    expect(one).not.toHaveProperty("round");
});

test.each([
  ["repeating-id", 12],
  ["repeating-id", ["a"]],
  ["creation-date", 1_775_023_200],
  ["creation-date", "last week"],
  ["creation-date", undefined],
])(
  "a round whose %p is %p stops the read with a message",
  async (field, value) => {
    const read = readWith((data) =>
      Object.assign(itemOfCase(data, "in Someday").attributes, {
        "repeating-id": TEMPLATE_ID,
        "creation-date": CREATED,
        [field]: value,
      }),
    );
    await expect(read).rejects.toThrow(field);
  },
);

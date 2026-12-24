import { expect, test } from "bun:test";
import {
  FIELD_MAPPINGS,
  openProject,
  planningInput,
  type PlanningOverrides,
  STATUSES,
  TABLE,
  tableRecord,
} from "../../dev/planning/planning-data.ts";
import type { OpenProject } from "../things/projects.ts";
import { makePlan } from "./make-plan.ts";
import type { Texts } from "./plan.ts";

const TITLE = "Build a cedar birdhouse";
const plan = (overrides: PlanningOverrides) =>
  makePlan(planningInput(overrides));

function planLinked(
  project: Partial<OpenProject>,
  record: Record<string, unknown>,
  last?: string | Texts,
) {
  const { projects, issues } = plan({
    open: [openProject("P1", TITLE, { tags: ["Backlog"], ...project })],
    records: [tableRecord(1, TITLE, { "Things UUID": "P1", ...record })],
    lastSynced:
      last === undefined
        ? []
        : [
            {
              projectId: "P1",
              recordId: 1,
              ...(typeof last === "string" ? { note: last, goal: last } : last),
            },
          ],
  });
  const { recordChanges, ...decision } = projects[0]!;
  const written = recordChanges.map(({ field, to }) => [field, to]);
  return { ...decision, recordChanges, issues, written };
}

test("creating a record: it holds name, UUID, Goal and Status in the fields the mapping names", () => {
  const renamed = {
    Titel: "title",
    Ziel: "notes",
    Bereich: "area",
    Stand: "status",
    Kennung: "id",
  };
  const { projects } = plan({
    open: [
      openProject("P1", ` ${TITLE} `, {
        notes: "Six boards.\n",
        area: "Personal",
      }),
    ],
    fieldMappings: renamed,
    table: {
      title: "Projekte",
      primaryKey: "Nr",
      fields: [
        { title: "Titel", type: "SingleLineText" },
        { title: "Kennung", type: "SingleLineText" },
        { title: "Ziel", type: "LongText" },
        { title: "Bereich", type: "MultiSelect", options: ["Personal"] },
        { title: "Stand", type: "SingleSelect", options: STATUSES },
        { title: "Goal", type: "LongText" },
      ],
    },
  });
  expect(projects[0]!.decision).toBe("create");
  expect(projects[0]!.recordChanges).toMatchObject([
    { field: "Titel", from: null, to: TITLE },
    { field: "Kennung", from: null, to: "P1" },
    { field: "Ziel", from: null, to: "Six boards." },
    { field: "Bereich", from: null, to: "Personal" },
    { field: "Stand", from: null, to: "Potential Projects" },
  ]);
});

test("a mapped field does not exist: planning stops and names it", () => {
  const fieldMappings = { ...FIELD_MAPPINGS, "Old notes": "notes" };
  expect(() => plan({ fieldMappings })).toThrow('the field "Old notes"');
});

test.each([
  [{ ...FIELD_MAPPINGS, "Progress Notes": "notes" }, '"Goal" and "Progress'],
  [{ ...FIELD_MAPPINGS, "Progress Notes": "note" }, 'to "note"'],
  [{ ...FIELD_MAPPINGS, Id: "notes" }, "primary key"],
  [{ "Project Name": "title", "Things UUID": "id" }, 'no field to "status"'],
  [{}, 'no field to "title"'],
])("the mapping %p stops the planning", (fieldMappings, message) => {
  expect(() => plan({ fieldMappings })).toThrow(message);
});

test("a table without the option for new records stops the planning", () => {
  const fields = TABLE.fields.map((field) =>
    field.title === "Status" ? { ...field, options: ["Backlog"] } : field,
  );
  expect(() => plan({ table: { ...TABLE, fields } })).toThrow(
    'no option "Potential Projects"',
  );
});

test("an area option with a comma stops the planning and is named", () => {
  const withOption = (type: string) =>
    TABLE.fields.map((field) =>
      field.title === "Area"
        ? { ...field, type, options: ["Home, garden"] }
        : field,
    );
  expect(() =>
    plan({ table: { ...TABLE, fields: withOption("MultiSelect") } }),
  ).toThrow('the option "Home, garden"');
  expect(() =>
    plan({ table: { ...TABLE, fields: withOption("SingleSelect") } }),
  ).not.toThrow();
});

test("fields that are not mapped are not written", () => {
  const { Goal: _, Area: __, ...fieldMappings } = FIELD_MAPPINGS;
  const { projects, issues } = plan({
    fieldMappings,
    open: [openProject("P1", TITLE, { notes: "Six boards.", area: "Nowhere" })],
    records: [tableRecord(1, TITLE, { Goal: "Other" })],
  });
  expect(projects[0]).toMatchObject({
    recordChanges: [{ field: "Things UUID" }],
    note: null,
    texts: null,
  });
  expect(issues).toEqual([]);
});

test("no area: the record's area is not written", () => {
  for (const area of [null, "", " "])
    expect(planLinked({ area }, { Area: "Personal" }).written).toEqual([]);
});

test("an unknown area: the other fields are still planned and an issue is raised", () => {
  const { written, issues } = planLinked(
    { area: "Nowhere", notes: "Six boards." },
    { Area: "Personal" },
  );
  expect(written).toEqual([["Goal", "Six boards."]]);
  expect(issues).toMatchObject([
    {
      kind: "invalid_value",
      property: "area",
      value: "Nowhere",
      allowed: ["defer"],
    },
  ]);
});

test.each([
  [null, "Personal"],
  ["", "Personal"],
  ["Authoring", "Personal"],
  ["Authoring,Workshop", "Authoring,Workshop,Personal"],
])("a record with area %p gets %p", (held, area) => {
  expect(planLinked({ area: "Personal" }, { Area: held }).written).toEqual([
    ["Area", area],
  ]);
});

test("a record that has the project's area among others keeps them", () => {
  const record = { Area: "Authoring,Personal" };
  expect(planLinked({ area: "Personal" }, record).decision).toBe("unchanged");
});

test.each([
  [{ notes: "Six boards.\n" }, { Goal: "Six boards." }],
  [{ notes: "One.\nTwo." }, { Goal: "One.\r\nTwo.  " }],
  [{ notes: "Caf\u00e9" }, { Goal: "Cafe\u0301" }],
  [{ notes: "" }, { Goal: null }],
  [{ notes: " \n" }, { Goal: "" }],
  [{ title: `${TITLE} ` }, { "Project Name": TITLE }],
  [{ tags: [] }, { Status: null }],
  [{ tags: [] }, { Status: "" }],
])("nothing differs between %p and %p: no write is planned", (one, other) => {
  const { decision, written, note, tags } = planLinked(one, other);
  expect({ decision, written, note, tags }).toEqual({
    decision: "unchanged",
    written: [],
    note: null,
    tags: null,
  });
});

test("only the notes differ: only the Goal is planned", () => {
  const { recordChanges, note, tags } = planLinked(
    { notes: "Seven boards." },
    { Goal: "Six boards." },
    "Six boards.",
  );
  expect(recordChanges).toEqual([
    {
      field: "Goal",
      property: "notes",
      from: "Six boards.",
      to: "Seven boards.",
      why: "Only the note was edited since the last sync.",
    },
  ]);
  expect([note, tags]).toEqual([null, null]);
});

test("the names differ: the record's name is updated, also when only its case differs", () => {
  for (const held of ["Old name", TITLE.toUpperCase()])
    expect(planLinked({}, { "Project Name": held }).written).toEqual([
      ["Project Name", TITLE],
    ]);
});

test("a project that lost its title does not clear the record's name", () => {
  const { written, issues } = planLinked({ title: " " }, {});
  expect(written).toEqual([]);
  expect(issues).toMatchObject([
    { kind: "invalid_value", property: "title", record: { id: 1 } },
  ]);
});

test("the note is empty: the Goal is kept and fills the note, also when the note was cleared", () => {
  for (const lastText of [undefined, "Six boards."]) {
    const { written, note, issues } = planLinked(
      { notes: " \n" },
      { Goal: "Six boards." },
      lastText,
    );
    expect(written).toEqual([]);
    expect(note).toMatchObject({ from: " \n", to: "Six boards." });
    expect(issues).toEqual([]);
  }
});

test("the Goal is empty: the note fills it, also when the Goal was cleared", () => {
  for (const lastText of [undefined, "Six boards."]) {
    const { written, note } = planLinked(
      { notes: "Six boards." },
      { Goal: null },
      lastText,
    );
    expect(written).toEqual([["Goal", "Six boards."]]);
    expect(note).toBeNull();
  }
});

test("only one side was edited: its text goes to the other side and no issue is raised", () => {
  const noteEdited = planLinked(
    { notes: "New" },
    { Goal: "Old one" },
    "Old one",
  );
  expect(noteEdited).toMatchObject({ written: [["Goal", "New"]], note: null });
  const goalEdited = planLinked(
    { notes: "Old one" },
    { Goal: "Old" },
    "Old one",
  );
  expect(goalEdited).toMatchObject({ written: [], note: { to: "Old" } });
  expect([...noteEdited.issues, ...goalEdited.issues]).toEqual([]);
});

test("both hold different text: one merged text goes to both, the note first, and an issue is raised", () => {
  const merged = "From Things.\n\nFrom NocoDB.";
  for (const lastText of [undefined, "Older."]) {
    const result = planLinked(
      { notes: "From Things.\n" },
      { Goal: "From NocoDB." },
      lastText,
    );
    expect(result).toMatchObject({
      written: [["Goal", merged]],
      note: { from: "From Things.\n", to: merged },
      texts: { note: merged, goal: merged },
      issues: [
        {
          kind: "notes_merged",
          note: "From Things.\n",
          goal: "From NocoDB.",
          merged,
          allowed: ["keep", "text", "defer"],
        },
      ],
    });
  }
});

test("first linked with different text: it is merged, whatever other pairs held", () => {
  const { projects, issues } = plan({
    open: [openProject("P1", TITLE, { notes: "A" })],
    records: [tableRecord(1, TITLE, { Goal: "B" })],
    lastSynced: [{ projectId: "P1", recordId: 2, note: "B", goal: "B" }],
  });
  expect(projects[0]).toMatchObject({
    decision: "link",
    texts: { note: "A\n\nB", goal: "A\n\nB" },
  });
  expect(issues).toMatchObject([{ kind: "notes_merged" }]);
});

test("one text contains the other: the longer one is used and no issue is raised", () => {
  const [short, long] = ["Six boards", "Six boards and a tin roof."];
  const longNote = planLinked({ notes: long }, { Goal: short });
  expect(longNote).toMatchObject({ written: [["Goal", long]], note: null });
  const longGoal = planLinked({ notes: short }, { Goal: long });
  expect(longGoal).toMatchObject({ written: [], note: { to: long } });
  expect([...longNote.issues, ...longGoal.issues]).toEqual([]);
});

test.each([
  ["Budget 5", "Budget 500"],
  ["Budget 5", "Budget 5.50 each"],
  ["Budget 5", "Budget 5% of it"],
  ["Call Al", "Call Alice"],
  ["art", "start"],
  ["Caf", "Cafe\u0301"],
  ["学习日语", "学习日语口语"],
  ["日语", "学习日语"],
  ["ปลูกผัก", "ปลูกผักสวนครัว"],
])(
  "%p is only a piece of a word in %p: they are merged and flagged",
  (short, long) => {
    for (const [notes, Goal] of [
      [short, long],
      [long, short],
    ] as const) {
      const { texts, issues } = planLinked({ notes }, { Goal });
      const merged = `${notes}\n\n${Goal}`;
      expect(texts).toEqual({ note: merged, goal: merged });
      expect(issues).toMatchObject([{ kind: "notes_merged" }]);
    }
  },
);

test.each([
  ["Budget 5", "Budget 500, or Budget 5."],
  ["Six boards", 'He said "Six boards", twice'],
  ["Six boards", "Seven nails.\nSix boards\nGlue"],
  ["学习日语", "学习日语。买书"],
  ["买书。", "学习日语。买书。写字"],
])("%p is whole in %p: the longer one is used", (short, long) => {
  for (const [notes, Goal] of [
    [short, long],
    [long, short],
  ] as const)
    expect(planLinked({ notes }, { Goal })).toMatchObject({
      texts: { note: long, goal: long },
      issues: [],
    });
});

test("text synced for another record, or remembered in two versions, counts as unknown", () => {
  const known = [
    [{ projectId: "P1", recordId: 2, note: "B", goal: "B" }],
    [
      { projectId: "P1", recordId: 1, note: "A", goal: "A" },
      { projectId: "P1", recordId: 1, note: "B", goal: "B" },
    ],
  ];
  for (const lastSynced of known) {
    const { issues } = plan({
      open: [openProject("P1", TITLE, { notes: "A" })],
      records: [tableRecord(1, TITLE, { "Things UUID": "P1", Goal: "B" })],
      lastSynced,
    });
    expect(issues).toMatchObject([{ kind: "notes_merged" }]);
  }
});

test("One side saved the text differently: neither side is written while nobody edits, and the report lists it for as long as the words differ", () => {
  const held = { note: "Six boards.", goal: "Six boa" };
  const [project, record] = [
    openProject("P1", TITLE, { notes: held.note, tags: ["Backlog"] }),
    tableRecord(1, TITLE, { "Things UUID": "P1", Goal: held.goal }),
  ];
  const planHeld = (goal: string) =>
    plan({
      open: [project],
      records: [{ ...record, Goal: goal }],
      lastSynced: [{ projectId: "P1", recordId: 1, note: held.note, goal }],
    });
  const { projects, issues, report } = planHeld(held.goal);
  expect(projects[0]).toMatchObject({
    decision: "unchanged",
    recordChanges: [],
    note: null,
    texts: held,
  });
  expect(issues).toEqual([]);
  expect(report.differentTexts).toMatchObject([
    { project: { id: "P1" }, record: { id: 1 } },
  ]);

  const onlyFormatted = planHeld("* Six  boards");
  expect(onlyFormatted.projects[0]!.decision).toBe("unchanged");
  expect(onlyFormatted.report.differentTexts).toEqual([]);
  expect(planHeld("").projects[0]!.decision).toBe("unchanged");
});

test("It is edited later: when the words already differed, an edit of either side merges the two and raises it", () => {
  const held = { note: "Six boards.", goal: "Six boa" };
  for (const [notes, Goal] of [
    ["Seven nails.", held.goal],
    [held.note, "Seven nails."],
  ] as const) {
    const merged = `${notes}\n\n${Goal}`;
    expect(planLinked({ notes }, { Goal }, held)).toMatchObject({
      texts: { note: merged, goal: merged },
      issues: [{ kind: "notes_merged", merged }],
    });
  }
});

test("each side is compared with its own earlier text: an edit goes across when only the formatting had differed", () => {
  const held = { note: "One.\nTwo.", goal: "One.\n\nTwo." };
  expect(
    planLinked({ notes: held.note }, { Goal: "Three." }, held),
  ).toMatchObject({ written: [], note: { to: "Three." }, issues: [] });
  expect(
    planLinked({ notes: "Three." }, { Goal: held.goal }, held),
  ).toMatchObject({ written: [["Goal", "Three."]], note: null, issues: [] });
});

test("Only the formatting differs: the longer one goes to both sides and no issue is raised", () => {
  const [short, long] = ["One.\nTwo", "**One.**\n\nTwo."];
  for (const [notes, Goal] of [
    [short, long],
    [long, short],
  ] as const)
    expect(planLinked({ notes }, { Goal }, "Zero.")).toMatchObject({
      texts: { note: long, goal: long },
      issues: [],
    });
});

test.each([
  ["Buy milk", "- buy milk".replace("b", "B")],
  ["Buy milk", "> * Buy   milk."],
  ["Plan\nBuy milk", "# **Plan**\n\n- [Buy] _milk_!"],
  ["Budget 5 now", "**Budget 5** now"],
  ["One\nTwo", "One\n\n---\n\nTwo"],
  ["[x] Paint", "- [X] Paint"],
  ["He said yes", "He said “yes”…"],
])(
  "%j and %j differ only in formatting: the longer one is used",
  (short, long) => {
    for (const [notes, Goal] of [
      [short, long],
      [long, short],
    ] as const)
      expect(planLinked({ notes }, { Goal }, "Zero.")).toMatchObject({
        texts: { note: long, goal: long },
        issues: [],
      });
  },
);

test.each([
  ["1.5 m", "15 m"],
  ["-5", "5"],
  ["5 boards", "-5 boards"],
  ["Costs €50", "Costs $50"],
  ["☐ Paint", "☑ Paint"],
  ["- [ ] Paint", "- [x] Paint"],
  ["- [ ] Paint", "- Paint"],
  ['Cut 5" off', "Cut 5' off"],
  ["now here", "nowhere"],
  ["+ quiet\n- far", "- quiet\n+ far"],
  ["+ 200", "- 200"],
  ["~~Ann~~ Lee", "Ann ~~Lee~~"],
  ["Paint the shed", "The shed paint"],
  ["Call AL", "Call Al"],
  ["a + b", "a b"],
  ["wood & glue", "wood glue"],
  ["Rate 5%", "Rate 5"],
  ["-x", "x"],
  ["resume", "résumé"],
  ["**5**", "- 5 -"],
])(
  "A number or a mark differs: %j and %j are merged and flagged",
  (one, other) => {
    for (const [notes, Goal] of [
      [one, other],
      [other, one],
    ] as const)
      expect(planLinked({ notes }, { Goal }, "Zero.").issues).toMatchObject([
        { kind: "notes_merged" },
      ]);
  },
);

test("records in doubt get no project and don't count toward the limit", () => {
  const records = [1, 2, 3].map((id) =>
    tableRecord(id, ["Learn chess", "Dig a pond", "Bake rye"][id - 1]!),
  );
  const { newThingsProjects, report } = plan({
    records,
    recordsInDoubt: ["1"],
    limits: { maxNewThingsProjects: 2 },
  });
  expect(newThingsProjects.map(({ record }) => record.id)).toEqual([2, 3]);
  expect(report.heldBack).toEqual([]);
});

test("two texts without any letter or digit are not taken for the same", () => {
  const { issues } = planLinked({ notes: "🪁" }, { Goal: "🚀" });
  expect(issues).toMatchObject([{ kind: "notes_merged" }]);
});

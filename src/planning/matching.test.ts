import { expect, test } from "bun:test";
import {
  closedProject,
  openProject,
  planningInput,
  type PlanningOverrides,
  tableRecord,
} from "../../dev/planning/planning-data.ts";
import { makePlan } from "./make-plan.ts";

const TITLE = "Build a cedar birdhouse";
const plan = (overrides: PlanningOverrides) =>
  makePlan(planningInput(overrides));

function planOne(title: string, records: Record<string, unknown>[]) {
  const { projects, issues } = plan({
    open: [openProject("P1", title)],
    records,
  });
  return { project: projects[0]!, issues };
}

test("a record already carries the UUID: it is the project's record, whatever the titles say", () => {
  const { project, issues } = planOne(TITLE, [
    tableRecord(1, TITLE),
    tableRecord(2, "Something else", { "Things UUID": "P1" }),
  ]);
  expect(project).toMatchObject({ decision: "update", record: { id: 2 } });
  expect(issues).toEqual([]);
});

test("nothing similar exists: a record is created", () => {
  const { project, issues } = planOne(TITLE, [tableRecord(1, "Learn chess")]);
  expect(project).toMatchObject({ decision: "create", record: null });
  expect(issues).toEqual([]);
});

test.each([
  ["build A CEDAR birdhouse", TITLE],
  ["  Build a   cedar\u00a0birdhouse ", TITLE],
  ["Cafe\u0301", "Café"],
  ["STRASSE KEHREN", "Straße kehren"],
  ["ΟΔΟΣ", "οδος"],
])("titles that differ only in form: %p counts as %p", (held, title) => {
  const { project } = planOne(title, [tableRecord(1, held)]);
  expect(project).toMatchObject({ decision: "link", record: { id: 1 } });
});

test("two projects with the same title: neither is linked and an issue is raised for each", () => {
  const { projects, issues } = plan({
    open: [openProject("P1", TITLE), openProject("P2", TITLE.toUpperCase())],
    records: [tableRecord(1, TITLE)],
  });
  expect(projects.map(({ decision }) => decision)).toEqual(["issue", "issue"]);
  expect(projects.flatMap(({ recordChanges }) => recordChanges)).toEqual([]);
  expect(issues).toMatchObject([
    {
      kind: "ambiguous_match",
      project: { id: "P1" },
      otherProjects: [{ id: "P2" }],
      candidates: [
        { record: { id: 1 }, score: 1, holder: null, canLink: true },
      ],
      allowed: ["link", "defer"],
    },
    { project: { id: "P2" }, otherProjects: [{ id: "P1" }] },
  ]);
});

test("the title matches a record with a different UUID: it is kept and an issue is raised", () => {
  const { project, issues } = planOne(TITLE, [
    tableRecord(1, TITLE, { "Things UUID": "Other" }),
  ]);
  expect(project).toMatchObject({ decision: "issue", recordChanges: [] });
  expect(issues).toMatchObject([
    {
      kind: "uuid_conflict",
      candidates: [{ record: { id: 1 }, reason: "the same title" }],
      allowed: ["link", "create", "defer"],
    },
  ]);
});

test("a record that belongs to another open project is shown but can't be linked", () => {
  const { issues } = plan({
    open: [openProject("P1", TITLE), openProject("P2", TITLE)],
    records: [tableRecord(1, TITLE, { "Things UUID": "P2" })],
  });
  expect(issues).toMatchObject([
    {
      kind: "uuid_conflict",
      candidates: [
        { holder: { projectId: "P2", state: "open" }, canLink: false },
      ],
      allowed: ["create", "defer"],
    },
  ]);
});

test("a record of a finished project has the title: the candidate says whose UUID a link would replace", () => {
  const { issues } = plan({
    open: [openProject("P1", TITLE)],
    closed: [closedProject("P2", TITLE)],
    records: [tableRecord(1, TITLE, { "Things UUID": "P2" })],
  });
  expect(issues.filter(({ kind }) => kind === "uuid_conflict")).toMatchObject([
    {
      kind: "uuid_conflict",
      candidates: [
        { holder: { projectId: "P2", state: "completed" }, canLink: true },
      ],
      allowed: ["link", "create", "defer"],
    },
  ]);
});

test("a pair that is linked again uses the text it held after its last sync", () => {
  const [note, goal] = ["Six boards.", "Six boards.\nOne nail."];
  const { projects, issues } = plan({
    open: [openProject("P1", TITLE, { notes: note })],
    records: [tableRecord(1, TITLE, { Goal: goal })],
    lastSynced: [{ projectId: "P1", recordId: 1, note: goal, goal }],
  });
  expect(projects).toMatchObject([
    {
      decision: "link",
      note: null,
      recordChanges: [{ field: "Things UUID" }, { field: "Goal", to: note }],
    },
  ]);
  expect(issues).toEqual([]);
});

test("a repeating project keeps its record", () => {
  const { issues } = plan({
    open: [openProject("P1", TITLE)],
    setAside: [{ id: "P2", title: "Water ferns", reason: "repeating" }],
    records: [tableRecord(1, TITLE, { "Things UUID": "P2" })],
  });
  expect(issues).toMatchObject([
    {
      candidates: [{ holder: { state: "repeating" }, canLink: false }],
      allowed: ["create", "defer"],
    },
  ]);
});

test("a held record is not offered for linking beside a free one with the same title", () => {
  const { issues } = planOne(TITLE, [
    tableRecord(1, TITLE, { "Things UUID": "Gone" }),
    tableRecord(2, TITLE),
  ]);
  expect(issues).toMatchObject([
    {
      kind: "ambiguous_match",
      candidates: [
        { holder: { state: "missing" }, canLink: false },
        { holder: null, canLink: true },
      ],
      allowed: ["link", "defer"],
    },
  ]);
});

test("the only similar record belongs to another project, or is linked to it in this run: a record is created", () => {
  for (const uuid of ["P1", null, "Gone"]) {
    const { projects, issues } = plan({
      open: [openProject("P1", TITLE), openProject("P2", "Build a birdhouse")],
      records: [
        tableRecord(1, uuid === "Gone" ? "Build a birdhouse roof" : TITLE, {
          "Things UUID": uuid,
        }),
      ],
      ignored: { projects: uuid === "Gone" ? ["P1"] : [] },
    });
    expect(projects[1]!.decision).toBe("create");
    expect(issues).toEqual([]);
  }
});

test("a similar project that has a record does not stop a new project, but one with the same title does", () => {
  const planFor = (title: string, uuid: string | null) =>
    plan({
      open: [openProject("P1", "Garden shed")],
      records: [
        tableRecord(1, "Garden shed", { "Things UUID": uuid }),
        tableRecord(2, title),
      ],
    });
  for (const uuid of ["P1", null])
    expect(planFor("Garden shed roof", uuid).newThingsProjects).toMatchObject([
      { record: { id: 2 } },
    ]);
  expect(planFor("garden shed", "P1")).toMatchObject({
    newThingsProjects: [],
    report: { heldBack: [{ record: { id: 2 } }] },
  });
});

test.each([
  ["Build a bird house", "Build a birdhouse"],
  ["Write 1,000 words a day", "Write 1000 words a day"],
  ["Trip to Lisbon '26", "Trip to Lisbon 2026"],
  ["Homepage refresh", "Home page refresh"],
  ["To-do app", "Todo app"],
  ["Bathroom renovation", "Renovate bathroom"],
  ["Christmas party", "Xmas party"],
  ["Update CV", "CV"],
])(
  "%p and %p are not made twice: one question, nothing created",
  (one, other) => {
    const { projects, newThingsProjects, issues, report } = plan({
      open: [openProject("P1", one)],
      records: [tableRecord(1, other)],
    });
    expect(projects).toMatchObject([{ decision: "issue", recordChanges: [] }]);
    expect(newThingsProjects).toEqual([]);
    expect(issues).toMatchObject([
      { kind: "unmatched_project", candidates: [{ canLink: true }] },
    ]);
    expect(report.heldBack).toHaveLength(1);
  },
);

test("several records carry one UUID: choosing any of them clears all others and settles it", () => {
  const carriers = [1, 2, 3, 4, 5, 6, 7].map((id) =>
    tableRecord(id, `${TITLE} ${"again ".repeat(id)}`, {
      "Things UUID": "P1",
      Status: id === 7 ? "Completed: 2025" : "Backlog",
    }),
  );
  const open = [openProject("P1", TITLE)];
  const { issues, projects } = plan({ open, records: carriers });
  expect(projects).toMatchObject([{ decision: "issue", recordChanges: [] }]);
  expect(issues[0]!.candidates).toHaveLength(5);
  for (const { record, clears } of issues[0]!.candidates) {
    const cleared = clears.map(({ id }) => id);
    expect([record.id, ...cleared].toSorted()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const records = carriers.map((row) =>
      cleared.includes(row.Id as number) ? { ...row, "Things UUID": "" } : row,
    );
    const after = plan({ open, records });
    expect(after.projects).toMatchObject([
      { decision: "update", record: { id: record.id } },
    ]);
    expect(after.issues).toEqual([]);
  }
});

test("linking any other candidate clears nothing else", () => {
  const { issues } = planOne(TITLE, [
    tableRecord(1, TITLE),
    tableRecord(2, TITLE),
  ]);
  expect(issues[0]!.candidates).toMatchObject([{ clears: [] }, { clears: [] }]);
});

test("two open projects with the same title and no record: none is created and both are raised", () => {
  const { projects, issues } = plan({
    open: [openProject("P1", TITLE), openProject("P2", TITLE)],
  });
  expect(projects.map(({ decision }) => decision)).toEqual(["issue", "issue"]);
  expect(issues).toMatchObject([
    {
      kind: "ambiguous_match",
      candidates: [],
      otherProjects: [{ id: "P2" }],
      allowed: ["create", "defer"],
    },
    { otherProjects: [{ id: "P1" }] },
  ]);
});

test.each([
  ["closed", { Status: "Completed: 2025" }],
  ["linked to a missing project", { "Things UUID": "Gone" }],
])(
  "a record whose title another record has, which is %s, gets no project",
  (_, twin) => {
    const { newThingsProjects, report } = plan({
      records: [tableRecord(1, TITLE), tableRecord(2, TITLE, twin)],
    });
    expect(newThingsProjects).toEqual([]);
    expect(report.heldBack).toMatchObject([
      {
        record: { id: 1 },
        cause: "records with the same title",
        otherRecords: [{ id: 2 }],
      },
    ]);
  },
);

test("a finished project holds back a record with its title, even when it has another record", () => {
  const { newThingsProjects, report } = plan({
    closed: [closedProject("P1", TITLE)],
    records: [
      tableRecord(1, "Water ferns", {
        "Things UUID": "P1",
        Status: "Completed: 2026",
      }),
      tableRecord(2, TITLE),
    ],
  });
  expect(newThingsProjects).toEqual([]);
  expect(report.heldBack).toMatchObject([
    { record: { id: 2 }, projects: [{ id: "P1" }] },
  ]);
});

test("the ignore list alone keeps a record from getting a project", () => {
  const records = [tableRecord(1, TITLE)];
  expect(plan({ records }).newThingsProjects).toHaveLength(1);
  const { newThingsProjects, report } = plan({
    records,
    ignored: { records: [1] },
  });
  expect(newThingsProjects).toEqual([]);
  expect(report.ignored).toMatchObject([{ project: null, record: { id: 1 } }]);
});

test("a title that differs only in its signs is called similar, not the same", () => {
  const { report } = plan({
    closed: [closedProject("P1", "C#")],
    records: [tableRecord(1, "C++")],
  });
  expect(report.heldBack[0]!.why).toContain("a similar title");
  expect(report.heldBack[0]!.projects[0]!.score).toBeLessThan(1);
});

test.each([
  ["closed", [{ "Things UUID": "P1", Status: "Completed: 2025" }]],
  [
    "one of two with the UUID",
    [{ "Things UUID": "P1" }, { "Things UUID": "P1" }],
  ],
])(
  "a record that is not renamed because it is %s keeps counting under its own title",
  (_, rows) => {
    const { issues } = plan({
      open: [openProject("P1", "Water ferns"), openProject("P2", TITLE)],
      records: rows.map((row, index) => tableRecord(index + 1, TITLE, row)),
    });
    expect(issues.find(({ project }) => project?.id === "P2")).toMatchObject({
      kind: "uuid_conflict",
    });
  },
);

test("a record about to be renamed no longer counts as having its old title", () => {
  const { projects } = plan({
    open: [openProject("P1", "Learn chess"), openProject("P2", TITLE)],
    records: [tableRecord(1, TITLE, { "Things UUID": "P1" })],
  });
  expect(projects).toMatchObject([
    { decision: "update", recordChanges: [{ to: "Learn chess" }] },
    { decision: "create" },
  ]);
});

test("a similar record exists: no record is created and the issue lists it with score and reason", () => {
  const { project, issues } = planOne(TITLE, [
    tableRecord(1, "Build a birdhouse"),
  ]);
  expect(project).toMatchObject({ decision: "issue", recordChanges: [] });
  expect(issues).toMatchObject([
    {
      key: "unmatched_project:P1",
      kind: "unmatched_project",
      candidates: [
        {
          record: { id: 1, title: "Build a birdhouse", status: "Backlog" },
          score: 0.86,
          reason: "3 of 4 words match",
        },
      ],
      allowed: ["link", "create", "ignore", "defer"],
    },
  ]);
});

test("an issue lists at most five candidates, the best first", () => {
  const records = [
    ...[1, 2, 3, 4, 5].map((id) => tableRecord(id, `${TITLE} for bird ${id}`)),
    tableRecord(6, `${TITLE} now`),
  ];
  const candidates = planOne(TITLE, records).issues[0]!.candidates;
  expect(candidates.map(({ record }) => record.id)).toEqual([6, 1, 2, 3, 4]);
});

test.each([
  ["title", [tableRecord(1, TITLE), tableRecord(2, TITLE)]],
  [
    "UUID",
    [
      tableRecord(1, TITLE, { "Things UUID": "P1" }),
      tableRecord(2, "Chess", { "Things UUID": "P1" }),
    ],
  ],
])("several records with the project's %s raise an issue", (_, records) => {
  const { project, issues } = planOne(TITLE, records);
  expect(project).toMatchObject({ decision: "issue", recordChanges: [] });
  expect(issues).toMatchObject([
    {
      kind: "ambiguous_match",
      candidates: [{ record: { id: 1 } }, { record: { id: 2 } }],
    },
  ]);
});

test("a project without a title raises an issue instead of an empty record", () => {
  const { project, issues } = planOne(" ", [tableRecord(1, "")]);
  expect(project).toMatchObject({ decision: "issue", recordChanges: [] });
  expect(issues).toMatchObject([{ kind: "invalid_value", property: "title" }]);
});

test("an ignored project without a record is left alone, and one with a record still syncs", () => {
  const { projects, issues, report } = plan({
    open: [openProject("P1", TITLE), openProject("P2", "Learn chess")],
    records: [
      tableRecord(1, TITLE),
      tableRecord(2, "Chess", { "Things UUID": "P2" }),
    ],
    ignored: { projects: ["P1", "P2"], records: [1] },
  });
  expect(projects).toMatchObject([
    { decision: "leave alone", record: null },
    { decision: "update", recordChanges: [{ to: "Learn chess" }] },
  ]);
  expect(issues).toEqual([]);
  expect(report.ignored).toMatchObject([
    { project: { id: "P1" } },
    { record: { id: 1 } },
  ]);
});

test("a record created in NocoDB: a project is planned in Things and linked to the record", () => {
  const { newThingsProjects, report } = plan({
    open: [openProject("P1", "Learn chess")],
    areas: ["Personal", "Authoring"],
    records: [
      tableRecord(1, "Learn chess", { "Things UUID": "P1" }),
      tableRecord(2, TITLE, {
        Goal: "Six boards.\r\n",
        Area: "Workshop,Personal",
        Status: "2) Stones",
      }),
    ],
  });
  expect(newThingsProjects).toMatchObject([
    {
      record: { id: 2 },
      title: TITLE,
      notes: "Six boards.",
      area: "Personal",
      list: "anytime",
      statusTag: "2) Stones",
      linkField: "Things UUID",
      texts: { note: "Six boards.", goal: "Six boards.\r\n" },
    },
  ]);
  expect(report.heldBack).toEqual([]);
});

test.each([
  ["Potential Projects", "someday"],
  ["Backlog", "someday"],
  ["On Deck", "someday"],
  ["1) Boulders", "anytime"],
  ["2) Stones", "anytime"],
  ["3) Pebbles", "anytime"],
  [null, "someday"],
])("a project created for a record at %p goes to %s", (status, list) => {
  const { newThingsProjects } = plan({
    records: [tableRecord(1, TITLE, { Status: status })],
  });
  expect(newThingsProjects).toMatchObject([{ list, statusTag: status }]);
});

test("a new project gets its area only when exactly one of the record's areas exists in Things", () => {
  const { newThingsProjects } = plan({
    open: [openProject("P1", "Learn chess", { area: "Authoring" })],
    areas: ["Personal", "Workshop"],
    records: [
      tableRecord(1, TITLE, { Area: "Workshop,Personal" }),
      tableRecord(2, "Tune the piano", { Area: "Authoring" }),
      tableRecord(3, "Bake rye bread", { Area: "Workshop" }),
    ],
  });
  expect(newThingsProjects.map(({ area }) => area)).toEqual([
    null,
    null,
    "Workshop",
  ]);
});

test.each(["Completed: 2025", "Canceled", "On Hold"])(
  "no project is created for a record that is %s",
  (status) => {
    const { newThingsProjects, report } = plan({
      records: [tableRecord(1, TITLE, { Status: status })],
    });
    expect(newThingsProjects).toEqual([]);
    expect(report.heldBack).toEqual([]);
  },
);

test("the project was deleted in Things: none is created and it is reported as missing", () => {
  const { newThingsProjects, report } = plan({
    records: [tableRecord(1, TITLE, { "Things UUID": "Gone" })],
  });
  expect(newThingsProjects).toEqual([]);
  expect(report.goneProjects).toMatchObject([
    { projectId: "Gone", state: "missing", record: { id: 1 } },
  ]);
});

test.each([
  ["completed", { closed: [closedProject("P1", TITLE)] }],
  ["canceled", { closed: [closedProject("P1", TITLE, { state: "canceled" })] }],
  [
    "repeating",
    { setAside: [{ id: "P1", title: TITLE, reason: "repeating" }] },
  ],
  ["trashed", { setAside: [{ id: "P1", title: TITLE, reason: "trashed" }] }],
] as [string, PlanningOverrides][])(
  "a %s project has the title, or a similar one: no project is created and the report lists the record",
  (state, things) => {
    for (const title of [TITLE, "Build a birdhouse"]) {
      const { newThingsProjects, report } = plan({
        ...things,
        records: [tableRecord(1, title)],
      });
      expect(newThingsProjects).toEqual([]);
      expect(report.heldBack).toMatchObject([
        {
          record: { id: 1 },
          cause: "project in Things",
          projects: [{ id: "P1", state }],
        },
      ]);
    }
  },
);

test("two records have the same title: no project is created for either and the report lists both", () => {
  const { newThingsProjects, report } = plan({
    records: [tableRecord(1, TITLE), tableRecord(2, TITLE.toLowerCase())],
  });
  expect(newThingsProjects).toEqual([]);
  expect(report.heldBack).toMatchObject([
    { record: { id: 1 }, otherRecords: [{ id: 2 }] },
    { record: { id: 2 }, otherRecords: [{ id: 1 }] },
  ]);
});

test("too many at once: none is created and the report lists them all", () => {
  const titles = ["Learn chess", "Tune a piano", "Knit socks", "Bake rye"];
  const records = titles.map((title, index) => tableRecord(index + 1, title));
  const limits = { maxNewThingsProjects: 3 };
  const over = plan({ records, limits });
  expect(over.newThingsProjects).toEqual([]);
  expect(over.report.heldBack.map(({ cause }) => cause)).toEqual(
    titles.map(() => "limit"),
  );
  const within = plan({ records: records.slice(1), limits });
  expect(within.newThingsProjects).toHaveLength(3);
  expect(within.report.heldBack).toEqual([]);
});

test("a record without a name is listed, and gets no project", () => {
  const { newThingsProjects, report } = plan({ records: [tableRecord(1, "")] });
  expect(newThingsProjects).toEqual([]);
  expect(report.heldBack).toMatchObject([{ cause: "no title" }]);
});

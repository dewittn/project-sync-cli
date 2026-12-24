import { expect, test } from "bun:test";
import {
  closedProject,
  openProject,
  planningInput,
  type PlanningOverrides,
  TABLE,
  tableRecord,
} from "../../dev/planning/planning-data.ts";
import { makePlan } from "./make-plan.ts";

const TITLE = "Build a cedar birdhouse";
const LINKED = { "Things UUID": "P1" };
const plan = (overrides: PlanningOverrides) =>
  makePlan(planningInput(overrides));

function planTagsFor(tags: string[], status: string | null) {
  return plan({
    open: [openProject("P1", TITLE, { tags })],
    records: [tableRecord(1, TITLE, { ...LINKED, Status: status })],
  }).projects[0]!.tags;
}

test("a project completed this year: an issue proposes its year's status", () => {
  const { issues } = plan({
    closed: [closedProject("P1", TITLE, { closedOn: "2026-01-01" })],
    records: [tableRecord(1, TITLE, LINKED)],
  });
  expect(issues).toMatchObject([
    {
      kind: "project_completed",
      project: { id: "P1" },
      record: { id: 1, status: "Backlog" },
      completedOn: "2026-01-01",
      proposal: { field: "Status", from: "Backlog", to: "Completed: 2026" },
      allowed: ["set-status", "ignore", "defer"],
    },
  ]);
});

test("the year's option is missing: the issue says so and can only be ignored or deferred", () => {
  const { issues } = plan({
    closed: [closedProject("P1", TITLE, { closedOn: "2024-12-31" })],
    records: [tableRecord(1, TITLE, LINKED)],
  });
  expect(issues).toMatchObject([
    { proposal: null, allowed: ["ignore", "defer"] },
  ]);
  expect(issues[0]!.why).toContain('no option "Completed: 2024"');
});

test("a project is canceled, trashed or repeating: it is reported and no status is proposed", () => {
  const { issues, report } = plan({
    closed: [closedProject("P1", TITLE, { state: "canceled" })],
    setAside: [
      { id: "P2", title: "Learn chess", reason: "trashed" },
      { id: "P3", title: "Water ferns", reason: "repeating" },
    ],
    records: ["P1", "P2", "P3"].map((id, index) =>
      tableRecord(index + 1, `Record ${id}`, { "Things UUID": id }),
    ),
  });
  expect(issues).toEqual([]);
  expect(report.goneProjects).toMatchObject([
    { projectId: "P1", projectTitle: TITLE, state: "canceled" },
    { projectId: "P2", state: "trashed" },
    { projectId: "P3", state: "repeating" },
  ]);
});

test("a finished project whose record is closed too needs nothing", () => {
  const { issues, report } = plan({
    closed: [closedProject("P1", TITLE)],
    records: [
      tableRecord(1, TITLE, { ...LINKED, Status: "Completed: 2025" }),
      tableRecord(2, "Chess", { "Things UUID": "Gone", Status: "Canceled" }),
    ],
  });
  expect(issues).toEqual([]);
  expect(report.goneProjects).toEqual([]);
});

test("a completed project on the ignore list, by project or by record, raises nothing", () => {
  for (const ignored of [{ projects: ["P1"] }, { records: [1] }]) {
    const { issues, report } = plan({
      closed: [closedProject("P1", TITLE)],
      records: [tableRecord(1, TITLE, LINKED)],
      ignored,
    });
    expect(issues).toEqual([]);
    expect(report.ignored).toMatchObject([{ record: { id: 1 } }]);
  }
});

test.each(["Completed: 2025", "Canceled", "On Hold"])(
  "an open project with a record at %s: nothing changes, no issue is raised, and the report lists it",
  (status) => {
    for (const uuid of ["P1", null]) {
      const { projects, issues, report } = plan({
        open: [
          openProject("P1", TITLE, {
            notes: "New",
            area: "Nowhere",
            tags: ["Backlog"],
          }),
        ],
        records: [
          tableRecord(1, TITLE, { "Things UUID": uuid, Status: status }),
        ],
      });
      expect(projects).toMatchObject([
        { decision: "leave alone", recordChanges: [], note: null, tags: null },
      ]);
      expect(issues).toEqual([]);
      expect(report.closedRecords).toMatchObject([
        { project: { id: "P1" }, record: { id: 1, status } },
      ]);
    }
  },
);

test("the tag follows the record's Status, and other tags stay", () => {
  expect(planTagsFor(["Outdoors", "On Deck", "Backlog"], "2) Stones")).toEqual({
    from: ["Backlog", "On Deck", "Outdoors"],
    to: ["2) Stones", "Outdoors"],
    status: "2) Stones",
    why: 'The record\'s Status is "2) Stones".',
  });
});

test("the right tag is left alone, also when its case differs", () => {
  expect(planTagsFor(["Outdoors", "backlog"], "Backlog")).toBeNull();
});

test("the Status is empty: the plan removes status tags from the project", () => {
  for (const status of [null, ""])
    expect(planTagsFor(["Backlog", "Outdoors"], status)).toMatchObject({
      to: ["Outdoors"],
      status: null,
    });
});

test("the record was created in this run: the tag plan uses Potential Projects", () => {
  const { projects } = plan({
    open: [openProject("P1", TITLE, { tags: ["Backlog", "Outdoors"] })],
  });
  expect(projects[0]).toMatchObject({
    decision: "create",
    tags: { to: ["Outdoors", "Potential Projects"] },
  });
});

test("the possible values come from the table, so a new option counts at once", () => {
  const tagsWith = (options: string[]) =>
    plan({
      table: {
        ...TABLE,
        fields: TABLE.fields.map((field) =>
          field.title === "Status" ? { ...field, options } : field,
        ),
      },
      open: [openProject("P1", TITLE, { tags: ["Simmering"] })],
      records: [tableRecord(1, TITLE, LINKED)],
    }).projects[0]!.tags?.to;
  const options = ["Potential Projects", "Backlog"];
  expect(tagsWith(options)).toEqual(["Backlog", "Simmering"]);
  expect(tagsWith([...options, "Simmering"])).toEqual(["Backlog"]);
});

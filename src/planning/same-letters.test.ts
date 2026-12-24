import { expect, test } from "bun:test";
import {
  closedProject,
  openProject,
  planningInput,
  type PlanningOverrides,
  tableRecord,
} from "../../dev/planning/planning-data.ts";
import { makePlan } from "./make-plan.ts";

function plan(overrides: PlanningOverrides) {
  return makePlan(planningInput(overrides));
}

const [JOINED, SPACED] = ["Build a birdhouse", "Build a bird house"];

test.each([
  ["a free record", {}, true],
  ["a closed record", { Status: "Completed: 2025" }, true],
  ["another open project's record", { "Things UUID": "P2" }, false],
  ["a missing project's record", { "Things UUID": "Gone" }, false],
])(
  "%s has the same letters as a project: an issue is raised, nothing is linked or created",
  (_, held, canLink) => {
    const { projects, newThingsProjects, issues } = plan({
      open: [openProject("P1", SPACED), openProject("P2", JOINED)],
      records: [tableRecord(1, JOINED, held)],
      ignored: { projects: ["P2"] },
      limits: { similarityThreshold: 1 },
    });
    expect(projects[0]).toMatchObject({ decision: "issue", recordChanges: [] });
    expect(newThingsProjects).toEqual([]);
    expect(issues.find(({ project }) => project.id === "P1")).toMatchObject({
      kind: "unmatched_project",
      candidates: [{ record: { id: 1 }, canLink }],
    });
  },
);

test("a record linked in this run has the same letters as another project: that one raises an issue", () => {
  const { projects } = plan({
    open: [openProject("P1", SPACED), openProject("P2", JOINED)],
    records: [tableRecord(1, JOINED)],
  });
  expect(projects.map(({ decision }) => decision)).toEqual(["issue", "link"]);
});

test("a closed record with the project's own title is left alone, whatever has the same letters", () => {
  const { projects } = plan({
    open: [openProject("P1", SPACED), openProject("P2", JOINED)],
    records: [tableRecord(1, SPACED, { Status: "Completed: 2025" })],
  });
  expect(projects[0]).toMatchObject({ decision: "leave alone" });
});

test("a record with the same letters as a project that has a record is held back", () => {
  const { newThingsProjects, report } = plan({
    closed: [closedProject("P1", JOINED)],
    records: [
      tableRecord(1, "Water ferns", {
        "Things UUID": "P1",
        Status: "Completed: 2026",
      }),
      tableRecord(2, SPACED),
    ],
    limits: { similarityThreshold: 1 },
  });
  expect(newThingsProjects).toEqual([]);
  expect(report.heldBack).toMatchObject([
    { record: { id: 2 }, projects: [{ id: "P1" }] },
  ]);
});

test("two projects, or two records, with the same letters: none gets a counterpart", () => {
  const { projects, issues } = plan({
    open: [openProject("P1", SPACED), openProject("P2", JOINED)],
  });
  expect(projects.map(({ decision }) => decision)).toEqual(["issue", "issue"]);
  expect(issues).toMatchObject([
    { otherProjects: [{ id: "P2" }], allowed: ["create", "defer"] },
    { otherProjects: [{ id: "P1" }], allowed: ["create", "defer"] },
  ]);
  const { newThingsProjects, report } = plan({
    records: [tableRecord(1, SPACED), tableRecord(2, JOINED)],
  });
  expect(newThingsProjects).toEqual([]);
  expect(report.heldBack).toMatchObject([
    { otherRecords: [{ id: 2 }], why: expect.stringContaining("its letters") },
    { otherRecords: [{ id: 1 }] },
  ]);
});

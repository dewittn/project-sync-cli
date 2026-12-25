import { expect, test } from "bun:test";
import { Glob } from "bun";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { applyPlan } from "../../dev/planning/apply-plan.ts";
import {
  FIELD_MAPPINGS,
  openProject,
  planningInput,
  tableRecord,
  toTableRecords,
  toThingsProjects,
} from "../../dev/planning/planning-data.ts";
import {
  type ExpectedResult,
  listedProjects,
  listedRecords,
  ROUND_SCENARIOS,
  SCENARIOS,
} from "../../dev/scenarios/scenarios.ts";
import { makePlan } from "./make-plan.ts";
import type { Plan } from "./plan.ts";

const RESULT_OF: Record<string, ExpectedResult> = {
  unchanged: "leave alone",
  "leave alone": "leave alone",
  update: "update",
  link: "update",
  create: "create record",
  issue: "raise an issue",
};

function resultsOf({ projects, newThingsProjects }: Plan): ExpectedResult[] {
  return [
    ...projects.map(({ decision }) => RESULT_OF[decision]!),
    ...newThingsProjects.map(() => "create project" as const),
  ];
}

function countChanges({ projects }: Plan): number {
  return projects.flatMap(({ recordChanges }) => recordChanges).length;
}

function expectSettled(plan: Plan): void {
  expect(plan.newThingsProjects).toEqual([]);
  for (const { recordChanges, note, tags } of plan.projects)
    expect({ recordChanges, note, tags }).toEqual({
      recordChanges: [],
      note: null,
      tags: null,
    });
  const kinds = plan.issues.map(({ kind }) => kind);
  expect(kinds).not.toContain("notes_merged");
}

test.each(SCENARIOS.map((scenario) => [scenario.name, scenario] as const))(
  "the scenario %p gets its expected result, and nothing the second time",
  (_, { things, records, expected, alsoRaises = [] }) => {
    const input = planningInput({
      ...toThingsProjects(things),
      records: toTableRecords(records),
    });
    const plan = makePlan(input);
    expect([...new Set(resultsOf(plan))]).toEqual([expected]);
    if (expected !== "raise an issue")
      expect(plan.issues.map(({ kind }) => String(kind))).toEqual(alsoRaises);
    expectSettled(makePlan(applyPlan(input, plan)));
  },
);

test.each(
  ROUND_SCENARIOS.map((scenario) => [scenario.name, scenario] as const),
)(
  "%p: the round gets its expected result and Status, and nothing the second time",
  (_, { things, records, expected, alsoRaises = [], status }) => {
    const input = planningInput({
      ...toThingsProjects(things),
      records: toTableRecords(records),
    });
    const plan = makePlan(input);
    const after = applyPlan(input, plan);
    expect(after.records.map(({ Status }) => Status)).toEqual([status]);
    const results = resultsOf(plan);
    if (expected === "leave alone") expect(countChanges(plan)).toBe(0);
    else expect(results).toContain(expected);
    expect(plan.issues.map(({ kind }) => String(kind))).toEqual(alsoRaises);
    expectSettled(makePlan(after));
  },
);

test("all scenarios at once give the same results, and nothing the second time", () => {
  const input = planningInput({
    ...toThingsProjects(listedProjects()),
    records: toTableRecords(listedRecords()),
  });
  const plan = makePlan(input);
  for (const { things, records, expected } of SCENARIOS) {
    const names = records.map((record) => record["Project Name"]);
    const own = {
      ...plan,
      projects: plan.projects.filter(({ project }) =>
        things.some(({ id }) => id === project.id),
      ),
      newThingsProjects: plan.newThingsProjects.filter(({ title }) =>
        names.includes(title),
      ),
    };
    expect([...new Set(resultsOf(own))]).toEqual([expected]);
  }
  expectSettled(makePlan(applyPlan(input, plan)));
});

test("a project and a record that were read twice stop the planning", () => {
  const project = openProject("P1", "Learn chess");
  expect(() =>
    makePlan(
      planningInput({
        open: [project],
        closed: [],
        setAside: [{ ...project, reason: "trashed" }],
      }),
    ),
  ).toThrow("The project P1 was read twice");
  const record = tableRecord(1, "Learn chess");
  expect(() => makePlan(planningInput({ records: [record, record] }))).toThrow(
    "The record 1 was read twice",
  );
});

test.each([
  [{ "Project Name": "Learn chess" }, 'primary key "Id"'],
  [tableRecord(1, "Learn chess", { Goal: ["a"] }), 'than text in "Goal"'],
])("the unusable record %p stops the planning", (record, message) => {
  expect(() => makePlan(planningInput({ records: [record] }))).toThrow(message);
});

test("numbers and booleans in a record are read as text", () => {
  const { projects } = makePlan(
    planningInput({
      open: [openProject("P1", "1984", { notes: "true", tags: ["Backlog"] })],
      records: [
        tableRecord(1, "", {
          "Project Name": 1984,
          Goal: true,
          "Things UUID": "P1",
        }),
      ],
    }),
  );
  expect(projects[0]!.decision).toBe("unchanged");
});

test("the planner's files name no field and reach nothing outside their input", async () => {
  const files = [...new Glob("*.ts").scanSync(import.meta.dir)].filter(
    (file) => !file.endsWith(".test.ts"),
  );
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) {
    const source = await readFile(join(import.meta.dir, file), "utf8");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map(
      ([, name]) => name!,
    );
    expect(
      imports.filter(
        (name) =>
          !/^(\.\/[\w-]+|\.\.\/(failure|settings\/config|things\/projects))\.ts$/.test(
            name,
          ),
      ),
    ).toEqual([]);
    expect(source).not.toMatch(
      /\b(process|Bun|fetch|Date|Math\.random|crypto|performance|Intl|localeCompare|toLocale\w+)\b/,
    );
    if (imports.includes("../settings/config.ts"))
      expect(source).toContain("import type { FieldMappings }");
    for (const field of Object.keys(FIELD_MAPPINGS))
      expect(source).not.toMatch(new RegExp(`["'.]${field}["'\\]]`));
  }
});

import { expect, test } from "bun:test";
import { applyPlan } from "../../dev/planning/apply-plan.ts";
import { seededRandom, shuffle } from "../../dev/planning/generate.ts";
import { generateRounds } from "../../dev/planning/generate-rounds.ts";
import type { PlanningInput } from "./input.ts";
import { makePlan } from "./make-plan.ts";
import type { Plan } from "./plan.ts";
import { cleanText } from "./texts.ts";

const SEED = 20261225;
const RUNS = 6000;

const generated = (() => {
  const random = seededRandom(SEED);
  return Array.from({ length: RUNS }, () => {
    const input = generateRounds(random);
    return { input, plan: makePlan(input) };
  });
})();

const countWrites = ({ projects, newThingsProjects }: Plan) =>
  projects.filter(
    ({ recordChanges, note, tags }) => recordChanges.length || note || tags,
  ).length + newThingsProjects.length;

function endStateOf({ records, things }: PlanningInput) {
  const clean = (value: unknown) =>
    JSON.stringify(value, (_, one: unknown) =>
      typeof one === "string" ? cleanText(one) : one,
    );
  return {
    rows: records.map(({ Id: _id, ...row }) => clean(row)).toSorted(),
    projects: things.open
      .map((one) => clean({ ...one, tags: one.tags.toSorted() }))
      .toSorted(),
  };
}

test("the generated inputs reach every kind of round", () => {
  const rounds = generated.flatMap(({ plan }) =>
    plan.projects.flatMap(({ round }) => round ?? []),
  );
  expect(new Set(rounds.map(({ state }) => state)).size).toBe(3);
  for (const flag of ["isBack", "hasNewGoal", "mayRepeat", "endedAt"] as const)
    expect(rounds.some((round) => round[flag])).toBeTrue();
  expect(generated.some(({ plan }) => plan.report.earlierRounds)).toBeTrue();
  expect(
    rounds.some(
      ({ isBack, before, status }) => isBack && before.status !== status,
    ),
  ).toBeTrue();
  const asked = generated.flatMap(({ plan }) =>
    plan.issues.filter(
      (issue) => issue.kind === "project_completed" && issue.isRound,
    ),
  );
  expect(asked.length).toBeGreaterThan(10);
  const links = generated.flatMap(({ plan }) =>
    plan.issues.flatMap(({ candidates }) =>
      candidates.flatMap(({ asRound }) => asRound ?? []),
    ),
  );
  expect(links.some(({ status }) => status)).toBeTrue();
});

test("a plan with rounds that was applied leaves nothing to plan", () => {
  for (const [index, { input, plan }] of generated.entries())
    expect({
      index,
      writes: countWrites(makePlan(applyPlan(input, plan))),
    }).toEqual({ index, writes: 0 });
});

test("a run with rounds stopped after any part, and planned again, ends like a complete run", () => {
  const random = seededRandom(SEED);
  const isDone = () => random() < 0.5;
  for (const [index, { input, plan }] of generated.entries()) {
    const complete = endStateOf(applyPlan(input, plan));
    for (let attempt = 0; attempt < 3; attempt++) {
      const part: Plan = {
        ...plan,
        projects: plan.projects
          .filter(({ decision }) => decision !== "create" || isDone())
          .map((decided) => {
            const isWritten = decided.decision === "create" || isDone();
            return {
              ...decided,
              recordChanges: isWritten ? decided.recordChanges : [],
              note: isWritten && isDone() ? decided.note : null,
              tags: isWritten && isDone() ? decided.tags : null,
              texts: null,
            };
          }),
        newThingsProjects: plan.newThingsProjects.filter(isDone),
      };
      const stopped = applyPlan(input, part, undefined, isDone, isDone);
      const next = makePlan(stopped);
      expect({ index, ...endStateOf(applyPlan(stopped, next)) }).toEqual({
        index,
        ...complete,
      });
    }
  }
});

test("the order of rounds and records does not change the plan, and the plan is plain data", () => {
  const random = seededRandom(SEED);
  const mix = <T>(items: T[]) => shuffle(items, random);
  for (const { input, plan } of generated) {
    const { open, closed, setAside, areas } = input.things;
    const mixed = {
      ...input,
      things: {
        open: mix(open),
        closed: mix(closed),
        setAside: mix(setAside),
        areas,
      },
      records: mix(input.records),
    };
    expect(makePlan(mixed)).toEqual(plan);
    expect(JSON.parse(JSON.stringify(plan))).toStrictEqual(plan);
  }
});

test("every open project gets one decision, every issue a key of its own, and no record is given to two projects", () => {
  for (const { input, plan } of generated) {
    const open = input.things.open.map(({ id }) => id).toSorted();
    const ids = plan.projects.map(({ project }) => project.id);
    expect(ids.slice(0, open.length)).toEqual(open);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = plan.issues.map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    const written = plan.projects.flatMap(({ record, decision }) =>
      record && ["link", "update"].includes(decision) ? [record.id] : [],
    );
    expect(new Set(written).size).toBe(written.length);
  }
});

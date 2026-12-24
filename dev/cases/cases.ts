import { makePlan } from "../../src/planning/make-plan.ts";
import type { PlanningInput } from "../../src/planning/input.ts";
import type { Issue, Plan, RecordId } from "../../src/planning/plan.ts";
import type { ThingsProjects } from "../../src/things/projects.ts";
import {
  closedProject,
  openProject,
  planningInput,
  STATUSES,
  TABLE,
  tableRecord,
} from "../planning/planning-data.ts";

type ProjectState =
  | "open"
  | ThingsProjects["setAside"][number]["reason"]
  | "completed"
  | "canceled";
type CaseProject = {
  id?: string;
  title: string;
  state?: ProjectState;
  notes?: string;
  area?: string;
  completedOn?: string;
};
type CaseRecord = {
  id: number;
  title: string;
  status?: string | null;
  uuid?: string | null;
  goal?: string;
  area?: string;
};

export type Answer =
  | { choice: "link"; record: RecordId }
  | { choice: "create" | "ignore" | "ask" | "set-status" | "keep" | "text" };

export type MatchingCase = {
  name: string;
  about: "project" | "record";
  projects: CaseProject[];
  records: CaseRecord[];
  answer: Answer;
  madeUp?: boolean;
  hard?: string;
};

export type CaseResult = {
  name: string;
  outcome: "agrees" | "left to a person" | "contradicts";
  answer: string;
  decision: string;
};

const CHOICES: Answer["choice"][] = [
  "link",
  "create",
  "ignore",
  "ask",
  "set-status",
  "keep",
  "text",
];
const ONLY_ABOUT: Partial<Record<Answer["choice"], MatchingCase["about"]>> = {
  link: "project",
  keep: "project",
  text: "project",
  "set-status": "record",
};
const STATES = ["open", "completed", "canceled", "repeating", "trashed"];
const LEFT = "left to a person";
const UNTOUCHED = "ignore";
const PLACEHOLDER_DATE = "2026-01-01";

export function parseCases(text: string): MatchingCase[] {
  const cases = JSON.parse(text) as unknown;
  if (!Array.isArray(cases) || !cases.length)
    throw new Error("It holds no list of cases.");
  cases.forEach(checkCase);
  return cases as MatchingCase[];
}

export function checkCases(
  cases: MatchingCase[],
  similarityThreshold: number,
): CaseResult[] {
  return cases.map((one) => {
    const decision = describePlan(one, planCase(one, similarityThreshold));
    const answer = describeAnswer(one.answer);
    const outcome =
      decision === LEFT ? LEFT : decision === answer ? "agrees" : "contradicts";
    return { name: one.name, outcome, answer, decision };
  });
}

export function renderResults(
  results: CaseResult[],
  similarityThreshold: number,
): string {
  const count = (outcome: CaseResult["outcome"]) =>
    results.filter((result) => result.outcome === outcome).length;
  const automatic = results.length - count(LEFT);
  return [
    `${results.length} cases, similarity threshold ${similarityThreshold}`,
    `Decided automatically: ${automatic}, of which ${count("agrees")} agree with the answer`,
    `Left to a person: ${count(LEFT)}`,
    `Contradictions: ${count("contradicts")}`,
    ...results
      .filter(({ outcome }) => outcome === "contradicts")
      .map(
        ({ name, answer, decision }) =>
          `- ${name}: the answer is "${answer}", the plan says "${decision}"`,
      ),
  ].join("\n");
}

export function planCase(one: MatchingCase, similarityThreshold: number): Plan {
  return makePlan(readCase(one, similarityThreshold));
}

export function readCase(
  { projects, records }: MatchingCase,
  similarityThreshold: number,
): PlanningInput {
  const things = projects.map((project, index) => ({
    state: "open" as const,
    id: `Case${index + 1}`,
    ...project,
  }));
  return planningInput({
    open: things
      .filter(({ state }) => state === "open")
      .map(({ id, title, notes = "", area = null }) =>
        openProject(id, title, { notes, area }),
      ),
    closed: things.flatMap(({ id, title, state, completedOn, ...rest }) =>
      state === "completed" || state === "canceled"
        ? [
            closedProject(id, title, {
              state,
              closedOn: completedOn ?? PLACEHOLDER_DATE,
              notes: rest.notes ?? "",
              area: rest.area ?? null,
            }),
          ]
        : [],
    ),
    setAside: things.flatMap(({ id, title, state }) =>
      state === "repeating" || state === "trashed"
        ? [{ id, title, reason: state }]
        : [],
    ),
    table: tableFor(records),
    records: records.map(
      ({
        id,
        title,
        status = "Backlog",
        uuid = null,
        goal = null,
        area = null,
      }) =>
        tableRecord(id, title, {
          Status: status,
          "Things UUID": uuid,
          Goal: goal,
          Area: area,
        }),
    ),
    limits: { similarityThreshold, maxNewThingsProjects: records.length },
  });
}

export function issuesAbout(
  { about, projects, records }: MatchingCase,
  { issues }: Plan,
): Issue[] {
  return issues.filter(({ project, record }) =>
    about === "project"
      ? project.id === firstProjectId(projects)
      : record?.id === records[0]!.id,
  );
}

export function describePlan(one: MatchingCase, plan: Plan): string {
  if (one.about === "record") return describeRecord(plan, one.records[0]!.id);
  if (issuesAbout(one, plan).length) return LEFT;
  const { decision, record } = plan.projects.find(
    ({ project }) => project.id === firstProjectId(one.projects),
  )!;
  if (decision === "create") return "create";
  if (decision === "leave alone") return UNTOUCHED;
  return `link to ${record!.id}`;
}

function firstProjectId([first]: CaseProject[]): string {
  return first?.id ?? "Case1";
}

function describeRecord(plan: Plan, id: RecordId): string {
  if (plan.newThingsProjects.some(({ record }) => record.id === id))
    return "create";
  const linking = plan.projects.find(
    ({ decision, record }) => decision === "link" && record?.id === id,
  );
  if (linking) return `link to the project "${linking.project.title}"`;
  const isAsked = plan.issues.some(
    ({ record, candidates }) =>
      record?.id === id || candidates.some((one) => one.record.id === id),
  );
  return isAsked ? LEFT : UNTOUCHED;
}

function tableFor(records: CaseRecord[]): typeof TABLE {
  const options = [
    ...new Set([...STATUSES, ...records.flatMap(({ status }) => status ?? [])]),
  ];
  return {
    ...TABLE,
    fields: TABLE.fields.map((field) =>
      field.title === "Status" ? { ...field, options } : field,
    ),
  };
}

export function describeAnswer(answer: Answer): string {
  return answer.choice === "link" ? `link to ${answer.record}` : answer.choice;
}

function checkCase(value: unknown, index: number): void {
  const one = (value ?? {}) as Partial<MatchingCase>;
  const problem = findProblem(one);
  if (problem)
    throw new Error(`Case ${index + 1} (${one.name ?? "no name"}) ${problem}.`);
}

function findProblem(one: Partial<MatchingCase>): string | undefined {
  const { name, about, projects, records, answer } = one;
  if (typeof name !== "string") return 'lacks its "name"';
  if (about !== "project" && about !== "record")
    return 'has an "about" that is not "project" or "record"';
  if (one.hard !== undefined && typeof one.hard !== "string")
    return 'has a "hard" that is not a text';
  if (one.madeUp !== undefined && typeof one.madeUp !== "boolean")
    return 'has a "madeUp" that is not true or false';
  if (!Array.isArray(projects) || !Array.isArray(records))
    return 'lacks its list of "projects" or "records"';
  if (projects.some(({ title }) => typeof title !== "string"))
    return "has a project without a title";
  const details = [
    ...projects.flatMap(({ notes, area, completedOn }) => [
      notes,
      area,
      completedOn,
    ]),
    ...records.flatMap(({ goal, area }) => [goal, area]),
  ];
  if (details.some((text) => text !== undefined && typeof text !== "string"))
    return 'has "notes", an "area", a "goal" or a "completedOn" that is not a text';
  if (projects.some(({ state = "open" }) => !STATES.includes(state)))
    return `has a project whose "state" is not one of: ${STATES.join(", ")}`;
  if (
    records.some(
      ({ id, title }) => typeof id !== "number" || typeof title !== "string",
    )
  )
    return "has a record without a number as its id, or without a title";
  if (about === "project" && (projects[0]?.state ?? "open") !== "open")
    return "is about a project that is not open";
  if (!(about === "project" ? projects : records).length)
    return `is about a ${about} and lists none`;
  if (!answer || !CHOICES.includes(answer.choice))
    return `has an answer whose "choice" is not one of: ${CHOICES.join(", ")}`;
  if (about !== (ONLY_ABOUT[answer.choice] ?? about))
    return `is about a ${about}, so its answer can't be "${answer.choice}"`;
  if (answer.choice !== "link") return undefined;
  return records.some(({ id }) => id === answer.record)
    ? undefined
    : "links to a record that it does not list";
}

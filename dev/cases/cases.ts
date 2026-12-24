import { makePlan } from "../../src/planning/make-plan.ts";
import type { Plan, RecordId } from "../../src/planning/plan.ts";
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
type CaseProject = { id?: string; title: string; state?: ProjectState };
type CaseRecord = {
  id: number;
  title: string;
  status?: string | null;
  uuid?: string | null;
};

export type Answer =
  | { choice: "link"; record: RecordId }
  | { choice: "create" | "ignore" | "ask" };

export type MatchingCase = {
  name: string;
  about: "project" | "record";
  projects: CaseProject[];
  records: CaseRecord[];
  answer: Answer;
};

export type CaseResult = {
  name: string;
  outcome: "agrees" | "left to a person" | "contradicts";
  answer: string;
  decision: string;
};

const CHOICES = ["link", "create", "ignore", "ask"];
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
    const decision = decide(one, similarityThreshold);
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

function decide(
  { about, projects, records }: MatchingCase,
  similarityThreshold: number,
): string {
  const things = projects.map((project, index) => ({
    state: "open" as const,
    id: `Case${index + 1}`,
    ...project,
  }));
  const plan = makePlan(
    planningInput({
      open: things
        .filter(({ state }) => state === "open")
        .map(({ id, title }) => openProject(id, title)),
      closed: things.flatMap(({ id, title, state }) =>
        state === "completed" || state === "canceled"
          ? [closedProject(id, title, { state, closedOn: PLACEHOLDER_DATE })]
          : [],
      ),
      setAside: things.flatMap(({ id, title, state }) =>
        state === "repeating" || state === "trashed"
          ? [{ id, title, reason: state }]
          : [],
      ),
      table: tableFor(records),
      records: records.map(({ id, title, status = "Backlog", uuid = null }) =>
        tableRecord(id, title, { Status: status, "Things UUID": uuid }),
      ),
      limits: { similarityThreshold, maxNewThingsProjects: records.length },
    }),
  );
  if (about === "record") return describeRecord(plan, records[0]!.id);
  const { decision, record } = plan.projects.find(
    ({ project }) => project.id === things[0]!.id,
  )!;
  if (decision === "create") return "create";
  if (decision === "issue") return LEFT;
  if (decision === "leave alone") return UNTOUCHED;
  return `link to ${record!.id}`;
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

function describeAnswer(answer: Answer): string {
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
  if (!Array.isArray(projects) || !Array.isArray(records))
    return 'lacks its list of "projects" or "records"';
  if (projects.some(({ title }) => typeof title !== "string"))
    return "has a project without a title";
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
  if (answer.choice !== "link") return undefined;
  if (about === "record") return 'is about a record, so it can\'t be "link"';
  return records.some(({ id }) => id === answer.record)
    ? undefined
    : "links to a record that it does not list";
}

import type { TableRecord } from "../nocodb/table.ts";
import type { MappedFields } from "../planning/mapping.ts";
import type {
  FieldChange,
  NewThingsProject,
  Plan,
  ProjectDecision,
  ProjectRef,
  ProjectState,
  RecordId,
  RecordRef,
  RoundChange,
  TagChange,
  Texts,
} from "../planning/plan.ts";
import type { NewProject } from "../things/project-writer.ts";
import type { OpenProject, ThingsProjects } from "../things/projects.ts";
import type { OpenCreation } from "./journal.ts";
import type { Change, Counts, MergeIssue, Values } from "./result.ts";

export type Snapshot = { things: ThingsProjects; records: TableRecord[] };

export type FoundProject = Omit<OpenProject, "tags"> & {
  state: ProjectState;
};

export type Step =
  | { kind: "update record" | "create record"; changes: FieldChange[] }
  | { kind: "write note"; from: string; to: string; why: string }
  | ({ kind: "set status tag" } & TagChange)
  | { kind: "create project"; project: NewProject; why: string }
  | { kind: "link new project"; field: string; from: unknown; why: string };

export type Task = {
  countsAs: keyof Counts;
  project: ProjectRef | null;
  record: RecordRef | null;
  expected: Values;
  steps: Step[];
  leftOut: Step[];
  texts: Texts | null;
  merge: MergeIssue | null;
  finishesMerge: string | null;
  settlesCreation: string | null;
  namesCreation: OpenCreation | null;
  round?: RoundChange;
};

export type TaskTools = {
  snapshot: Snapshot;
  fields: MappedFields;
  primaryKey: string;
  isTrial: boolean;
};

export type Identified = { creation: OpenCreation; isSuspect: boolean };

type PlanScope = {
  onlyProject: string | null;
  syncsStatus: boolean;
  blockedProjects: ReadonlySet<string>;
  blockedRecords: ReadonlySet<string>;
  identified: ReadonlyMap<string, Identified>;
};

const ID_OF_NEW_PROJECT = "the id of the new project";

const CHANGES_IN_THINGS: Step["kind"][] = [
  "write note",
  "set status tag",
  "create project",
];
const NOT_IN_TRIAL: Step["kind"][] = [...CHANGES_IN_THINGS, "link new project"];

const COUNTED: Partial<Record<ProjectDecision["decision"], keyof Counts>> = {
  unchanged: "unchanged",
  update: "updated",
  link: "linked",
  create: "recordsCreated",
};

export const EMPTY_TASK: Omit<Task, "countsAs"> = {
  project: null,
  record: null,
  expected: {},
  steps: [],
  leftOut: [],
  texts: null,
  merge: null,
  finishesMerge: null,
  settlesCreation: null,
  namesCreation: null,
};

export function toTasks(
  plan: Plan,
  tools: TaskTools,
  scope: PlanScope,
): Task[] {
  const { onlyProject, syncsStatus, blockedProjects, blockedRecords } = scope;
  const merges = plan.issues.filter(isMerge);
  const decided = plan.projects
    .filter(({ project }) => !onlyProject || project.id === onlyProject)
    .filter(
      ({ project, record, decision }) =>
        !["create", "link"].includes(decision) ||
        !(
          blockedProjects.has(project.id) ||
          blockedRecords.has(String(record?.id))
        ),
    )
    .flatMap((decision) => toProjectTask(decision, merges, tools, scope));
  if (onlyProject) return allowedTasks(decided, tools);
  const created = plan.newThingsProjects
    .filter(({ record }) => !blockedRecords.has(String(record.id)))
    .map((planned) => toCreationTask(planned, tools, syncsStatus));
  return allowedTasks([...decided, ...created], tools);
}

export function allowedTasks(
  tasks: Task[],
  { isTrial }: Pick<TaskTools, "isTrial">,
): Task[] {
  return isTrial ? tasks.map(leaveOutThings) : tasks;
}

function leaveOutThings(task: Task): Task {
  const leftOut = task.steps.filter(({ kind }) =>
    CHANGES_IN_THINGS.includes(kind),
  );
  if (!leftOut.length) return task;
  const steps = task.steps.filter(({ kind }) => !NOT_IN_TRIAL.includes(kind));
  return {
    ...task,
    countsAs: steps.length ? task.countsAs : "leftOut",
    steps,
    leftOut,
  };
}

export function isMerge(issue: { kind: string }): issue is MergeIssue {
  return issue.kind === "notes_merged";
}

export function findRecord(
  { snapshot, primaryKey }: TaskTools,
  id: RecordId | undefined,
): TableRecord | undefined {
  return snapshot.records.find((row) => String(row[primaryKey]) === String(id));
}

export function findProject(
  { things }: Snapshot,
  projectId: string,
): FoundProject | undefined {
  const { open, closed, setAside } = things;
  const found = [
    ...open.map((project) => ({ ...project, state: "open" as const })),
    ...closed,
    ...setAside.map(({ id, title, reason }) => ({
      id,
      title,
      notes: "",
      area: null,
      state: reason,
    })),
  ].find(({ id }) => id === projectId);
  if (!found) return undefined;
  const { id, title, notes, area, state } = found;
  return { id, title, notes, area, state };
}

export function readExpected(
  tools: TaskTools,
  id: RecordId | undefined,
): Values {
  const row = findRecord(tools, id);
  if (!row) return {};
  return Object.fromEntries(
    Object.values(tools.fields).map(({ title }) => [title, row[title] ?? null]),
  );
}

export function describeStep(task: Task, step: Step): Change {
  const { project, record } = task;
  const about = {
    projectId: project?.id ?? null,
    recordId: record?.id ?? null,
    title: project?.title ?? record?.title ?? "",
  };
  switch (step.kind) {
    case "update record":
    case "create record": {
      const pick = (from: (change: FieldChange) => unknown) =>
        Object.fromEntries(step.changes.map((one) => [one.field, from(one)]));
      const isNew = step.kind === "create record";
      return {
        side: "nocodb",
        action: isNew ? "create" : "update",
        ...about,
        old: isNew ? {} : pick(({ from }) => from),
        new: pick(({ to }) => to),
        why: [...new Set(step.changes.map(({ why }) => why))].join(" "),
        ...(task.round ? { round: task.round } : {}),
      };
    }
    case "write note":
      return {
        side: "things",
        action: "update",
        ...about,
        old: { notes: step.from },
        new: { notes: step.to },
        why: step.why,
      };
    case "set status tag":
      return {
        side: "things",
        action: "update",
        ...about,
        old: { tags: step.from },
        new: { tags: step.to },
        why: step.why,
      };
    case "create project":
      return {
        side: "things",
        action: "create",
        ...about,
        old: {},
        new: { ...step.project },
        why: step.why,
      };
    case "link new project":
      return {
        side: "nocodb",
        action: "update",
        ...about,
        old: { [step.field]: step.from },
        new: { [step.field]: ID_OF_NEW_PROJECT },
        why: step.why,
      };
  }
}

function toProjectTask(
  decided: ProjectDecision,
  merges: MergeIssue[],
  tools: TaskTools,
  { syncsStatus, identified }: PlanScope,
): Task[] {
  const { project, record, decision, note, tags, recordChanges } = decided;
  const countsAs = COUNTED[decision];
  if (!countsAs) return [];
  const steps: Step[] = [];
  if (recordChanges.length)
    steps.push({
      kind: decision === "create" ? "create record" : "update record",
      changes: recordChanges,
    });
  if (note) steps.push({ kind: "write note", ...note });
  if (tags && syncsStatus) steps.push({ kind: "set status tag", ...tags });
  return [
    {
      ...EMPTY_TASK,
      countsAs: steps.length ? countsAs : "unchanged",
      project,
      record,
      expected: readExpected(tools, record?.id),
      steps,
      texts: decided.texts,
      ...identifiedCreation(decided, identified),
      merge: merges.find((issue) => issue.project.id === project.id) ?? null,
      ...(decided.round ? { round: decided.round } : {}),
    },
  ];
}

function identifiedCreation(
  { decision, record }: ProjectDecision,
  identified: PlanScope["identified"],
): Partial<Task> {
  const found = decision === "link" && identified.get(String(record?.id));
  if (!found) return {};
  const { creation, isSuspect } = found;
  return {
    settlesCreation: creation.change.id,
    namesCreation: isSuspect ? creation : null,
  };
}

function toCreationTask(
  planned: NewThingsProject,
  tools: TaskTools,
  syncsStatus: boolean,
): Task {
  const { record, title, notes, list, statusTag, linkField, why } = planned;
  const { areas } = tools.snapshot.things;
  const area = areas.find((name) => name.trim() === planned.area) ?? null;
  const expected = readExpected(tools, record.id);
  return {
    ...EMPTY_TASK,
    countsAs: "projectsCreated",
    record,
    expected,
    steps: [
      {
        kind: "create project",
        project: {
          title,
          notes,
          area,
          list,
          status: syncsStatus ? statusTag : null,
        },
        why,
      },
      {
        kind: "link new project",
        field: linkField,
        from: expected[linkField] ?? null,
        why: "Links the record to its new project.",
      },
    ],
    texts: planned.texts,
  };
}

import { planChosenPair } from "../planning/choice.ts";
import type { Property, RecordId } from "../planning/plan.ts";
import { cleanText, isSameText } from "../planning/texts.ts";
import type { Choice } from "./choices.ts";
import { isSaved } from "./owner-lines.ts";
import { findCandidate } from "./owner-pick.ts";
import type { PassScope, Prepared, SyncParts } from "./pass.ts";
import { carriersOfRounds, type Situation } from "./queue.ts";
import type { Recovery } from "./recovery.ts";
import type { SyncIssue } from "./result.ts";
import { findCreated, tasksToRetry } from "./retry.ts";
import type { RunRecords } from "./run-records.ts";
import {
  EMPTY_TASK,
  findProject,
  findRecord,
  readExpected,
  allowedTasks,
  type Step,
  type Task,
  toTasks,
} from "./tasks.ts";
import { isSameId, textOf } from "./values.ts";

export type Work =
  | { obstacle: string }
  | { tasks: Task[]; isCarriedOut: boolean; settles?: string[] };

const CHANGED = "the project or the record has changed since it was chosen";
const IN_DOUBT =
  "an earlier creation in Things that involves it has no clear answer yet";
const CLOSED = "it is no longer open";
const TEXT_CHANGED = "one of the two texts was edited since it was chosen";
const HAS_RECORD =
  "the project has a record by now, and nothing shows that prjsync made it";
const ALREADY_SO = "it is already so, and nothing shows that prjsync did it";
const DOES_MORE = "a sync would now change something else than what was shown";
const NO_STATUS =
  "the table has no option for the Status that a new round gets";
const NOTHING_LEFT = "nothing is left to change for it";
const SAVED_ELSEWHERE = ["keep", "ignore", "defer", "none of them"];

export function findWork(
  parts: SyncParts,
  choice: Choice,
  situation: Situation,
  { scope, hasBegun }: { scope: PassScope; hasBegun: boolean },
): Work {
  const work = planWork(parts, choice, situation, scope);
  const isByHand = "tasks" in work && work.isCarriedOut && !hasBegun;
  if (!isByHand || SAVED_ELSEWHERE.includes(choice.resolution)) return work;
  return { obstacle: choice.onlyProperty ? NOTHING_LEFT : ALREADY_SO };
}

export function planWork(
  parts: Pick<SyncParts, "records" | "decisions">,
  choice: Choice,
  situation: Situation,
  scope: PassScope,
): Work {
  const { prepared } = situation;
  switch (choice.resolution) {
    case "link":
    case "create":
      return pairWork(choice, situation, scope, parts.records);
    case "set-status":
      return statusWork(choice, situation);
    case "text":
      return textWork(choice, prepared);
    case "retry": {
      const tasks = tasksToRetry(parts.records, prepared, choice);
      if (!tasks) return { obstacle: DOES_MORE };
      const { onlyProperty } = choice;
      const asked = onlyProperty
        ? tasks.map((task) => limitTo(onlyProperty, task))
        : tasks;
      const isLeft = asked.some(({ steps }) => steps.length);
      return { tasks: asked, isCarriedOut: !isLeft };
    }
    case "none of them":
      return noneWork(choice, prepared);
    case "keep":
    case "ignore":
    case "defer": {
      const { key } = choice.issue;
      const isCarriedOut = isSaved(parts.decisions, choice);
      const isListed = situation.issues.some((issue) => issue.key === key);
      return isListed || isCarriedOut
        ? { tasks: [], isCarriedOut }
        : { obstacle: CLOSED };
    }
  }
}

function pairWork(
  choice: Choice,
  { prepared, issues }: Situation,
  scope: PassScope,
  records: RunRecords,
): Work {
  const { tools, plan, input, tasks: planned } = prepared;
  const { resolution, project, record, clears } = choice;
  const chosen = resolution === "link" ? record!.id : null;
  const carriers = carriersOfRounds(prepared, project!.id);
  const [own, ...others] = carriers;
  const isLanded =
    own !== undefined &&
    !others.length &&
    (chosen === null || isSameId(own, chosen));
  if (isLanded && chosen === null) {
    const created = findCreated(records, prepared, { project, record: null });
    if (!created.has(String(own))) return { obstacle: HAS_RECORD };
  }
  if (isLanded) return { tasks: planned, isCarriedOut: true };

  const issue = issues.find(({ key }) => key === choice.issue.key);
  if (!isStillOffered(choice, prepared, issue)) return { obstacle: CHANGED };
  const known = [chosen, ...clears.map((one) => one.record.id)];
  const isUnknown = (id: RecordId) => !known.some((one) => isSameId(one, id));
  if (carriers.some(isUnknown)) return { obstacle: CHANGED };
  if (!isUnchanged(choice, prepared, chosen)) return { obstacle: CHANGED };
  const pair = planChosenPair(input, project!.id, chosen);
  if (!pair) return { obstacle: CHANGED };
  if (pair.decision.decision === "issue") return { obstacle: NO_STATUS };
  const recovery =
    issue?.kind === "unclear_creation"
      ? settledBy(choice, prepared.recovery)
      : prepared.recovery;
  const isInDoubt =
    recovery.blockedProjects.has(project!.id) ||
    recovery.blockedRecords.has(String(chosen));
  if (isInDoubt) return { obstacle: IN_DOUBT };
  const pairTasks = toTasks(
    {
      ...plan,
      projects: [pair.decision],
      issues: pair.issues,
      newThingsProjects: [],
    },
    tools,
    { ...scope, ...recovery },
  );
  const clearing = clears
    .filter((one) => carriers.some((id) => isSameId(id, one.record.id)))
    .map((one) => clearTask(choice, one.record, prepared));
  return { tasks: [...clearing, ...pairTasks], isCarriedOut: false };
}

function isStillOffered(
  { resolution, project, record, isPicked }: Choice,
  prepared: Prepared,
  issue: SyncIssue | undefined,
): boolean {
  if (!issue) return false;
  if (resolution === "create") return true;
  if (issue.kind === "unclear_creation")
    return issue.projects.some(({ id }) => id === project!.id);
  const candidate = isPicked
    ? findCandidate(prepared, project!, record!.id)
    : issue.candidates.find((one) => isSameId(one.record.id, record!.id));
  return candidate?.canLink ?? false;
}

function settledBy({ record }: Choice, recovery: Recovery): Recovery {
  const identified = new Map(recovery.identified);
  const unclear = findUnclear(recovery, record!.id);
  if (unclear)
    identified.set(String(record!.id), {
      creation: unclear.creation,
      isSuspect: true,
    });
  return {
    ...recovery,
    identified,
    blockedProjects: new Set(),
    blockedRecords: new Set(),
  };
}

function findUnclear({ unclear }: Recovery, recordId: RecordId) {
  return unclear.find(({ record }) => isSameId(record.id, recordId));
}

function noneWork({ record }: Choice, { recovery, tools }: Prepared): Work {
  const row = findRecord(tools, record!.id);
  if (!row || cleanText(textOf(row[tools.fields.id.title])))
    return { obstacle: CHANGED };
  const unclear = findUnclear(recovery, record!.id);
  return {
    tasks: [],
    isCarriedOut: !unclear,
    settles: unclear ? [unclear.creation.change.id] : [],
  };
}

function limitTo(only: Property, task: Task): Task {
  if (only === "status" && task.round) return task;
  const steps = task.steps.flatMap((step): Step[] => {
    if (step.kind === "create record") return [step];
    if (step.kind !== "update record") return [];
    const changes = step.changes.filter(({ property }) => property === only);
    return changes.length ? [{ ...step, changes }] : [];
  });
  return { ...task, steps, leftOut: [], texts: null, merge: null };
}

function clearTask(
  { project, record }: Choice,
  cleared: Choice["clears"][number]["record"],
  { tools }: Prepared,
): Task {
  const field = tools.fields.id.title;
  const expected = readExpected(tools, cleared.id);
  return {
    ...EMPTY_TASK,
    countsAs: "finished",
    project,
    record: cleared,
    expected,
    steps: [
      {
        kind: "update record",
        changes: [
          {
            field,
            property: "id",
            from: textOf(expected[field]),
            to: "",
            why: `The project is linked to record ${record!.id} instead.`,
          },
        ],
      },
    ],
  };
}

function statusWork(choice: Choice, { prepared, issues }: Situation): Work {
  const { tools } = prepared;
  const { record, project, proposal } = choice;
  if (!proposal || !findRecord(tools, record!.id)) return { obstacle: CHANGED };
  const expected = readExpected(tools, record!.id);
  const current = textOf(expected[proposal.field]);
  if (current === proposal.to) return { tasks: [], isCarriedOut: true };
  if (!isUnchanged(choice, { tools }, record!.id)) return { obstacle: CHANGED };
  const issue = issues.find(({ key }) => key === choice.issue.key);
  const round = issue?.kind === "project_completed" && issue.round;
  return {
    isCarriedOut: false,
    tasks: [
      {
        ...EMPTY_TASK,
        countsAs: "updated",
        project,
        record,
        expected,
        steps: [{ kind: "update record", changes: [proposal] }],
        ...(round ? { round } : {}),
      },
    ],
  };
}

function textWork(choice: Choice, { tools }: Prepared): Work {
  const { project, record, before } = choice;
  const text = choice.text!;
  const field = tools.fields.notes?.title ?? "";
  const open = tools.snapshot.things.open.find(({ id }) => id === project!.id);
  const row = findRecord(tools, record!.id);
  if (!open || !row) return { obstacle: CHANGED };
  const goal = textOf(row[field]);
  const isNew = (held: string) => isSameText(held, text);
  const isEdited = (held: string, old: unknown) => !isNew(held) && held !== old;
  if (isEdited(open.notes, before.project?.notes))
    return { obstacle: TEXT_CHANGED };
  if (isEdited(goal, textOf(before.record?.[field])))
    return { obstacle: TEXT_CHANGED };

  const why = "The merged text is replaced with a tidied one.";
  const steps: Step[] = [];
  if (!isNew(goal))
    steps.push({
      kind: "update record",
      changes: [{ field, property: "notes", from: goal, to: text, why }],
    });
  if (!isNew(open.notes))
    steps.push({ kind: "write note", from: open.notes, to: text, why });
  const tasks = allowedTasks(
    [
      {
        ...EMPTY_TASK,
        countsAs: "updated",
        project,
        record,
        expected: readExpected(tools, record!.id),
        steps,
        texts: { note: open.notes, goal },
      },
    ],
    tools,
  );
  const isCarriedOut = tasks.every((task) => !task.steps.length);
  return { isCarriedOut, tasks };
}

function isUnchanged(
  { before, project }: Choice,
  { tools }: Pick<Prepared, "tools">,
  recordId: RecordId | null,
): boolean {
  const isSame = (one: unknown, other: unknown) =>
    JSON.stringify(one) === JSON.stringify(other);
  const found = findProject(tools.snapshot, project!.id);
  if (!isSame(found ?? null, before.project)) return false;
  return (
    recordId === null || isSame(readExpected(tools, recordId), before.record)
  );
}

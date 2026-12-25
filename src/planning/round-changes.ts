import type { ClosedProject, OpenProject } from "../things/projects.ts";
import { completedIssue } from "./closed-projects.ts";
import {
  type Changes,
  findSyncedTexts,
  NO_CHANGES,
  planChanges,
} from "./changes.ts";
import type { SyncedTexts } from "./input.ts";
import { raiseIssue } from "./issues.ts";
import type { MappedFields } from "./mapping.ts";
import type {
  Candidate,
  FieldChange,
  Issue,
  ProjectDecision,
  RoundChange,
} from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { arriveAt, findEnd, type StatusTools } from "./round-status.ts";
import { endOf, isClosedRound, type Round } from "./rounds.ts";
import { completedStatus, isClosedStatus } from "./status.ts";
import { cleanText, haveSameWords, isSameText } from "./texts.ts";

export type RoundTools = StatusTools & { lastSynced: SyncedTexts[] };

type DecidedRound = { decision: ProjectDecision; issues: Issue[] };
type End = {
  status: string | null;
  why: string;
  endedAt: string | null;
  isRepeated: boolean;
  issues: Issue[];
};

const NEW_NOTE =
  "The new round brings its own note, and the round before keeps the old text in Things.";
const DELETED =
  "The latest round was deleted, so the record gets back the Status it had before that round.";
const GOES_ALONG = "The record goes with the rounds of a repeating project.";
const NO_END = {
  why: DELETED,
  endedAt: null,
  isRepeated: false,
  issues: [],
};

export function takesRound(project: Round, record: SyncRecord): boolean {
  return isClosedRound(project) || record.projectId !== project.id;
}

export function decideRound(
  project: Round,
  decision: "link" | "update",
  record: SyncRecord,
  tools: RoundTools,
): DecidedRound {
  return isClosedRound(project)
    ? followClosed(project, decision, record, tools)
    : followOpen(project, decision, record, tools);
}

export function foreseeLink(
  project: Round | undefined,
  record: SyncRecord,
  tools: RoundTools,
): Pick<Candidate, "asRound"> {
  if (!project || !takesRound(project, record)) return {};
  if (arriveAt(project, record, tools).needsOption)
    return { asRound: { needsOption: tools.newRoundStatus } };
  const { recordChanges, round } = decideRound(
    project,
    "link",
    record,
    tools,
  ).decision;
  const status = recordChanges.find(({ property }) => property === "status");
  const asRound = {
    ...(status ? { status: status.to } : {}),
    ...(round?.hasNewGoal ? { hasNewGoal: true as const } : {}),
  };
  return Object.keys(asRound).length ? { asRound } : {};
}

function followOpen(
  project: OpenProject,
  decision: "link" | "update",
  record: SyncRecord,
  tools: RoundTools,
): DecidedRound {
  const { fields, lastSynced } = tools;
  const arrival = arriveAt(project, record, tools);
  if (arrival.needsOption) return withoutOption(project, record, tools);
  const { status } = arrival.record.ref;
  const statusChange = toStatus(
    record,
    fields,
    status,
    arrival.isBack
      ? DELETED
      : "A new round of the repeating project has begun.",
  );
  const isKept = isGoalKept(project, record, tools);
  if (isClosedStatus(status)) {
    const moved = moveOnly(project, record, fields, isKept);
    return decided(
      project,
      decision,
      record,
      tools,
      {
        ...moved,
        recordChanges: [...moved.recordChanges, ...statusChange],
      },
      { isBack: arrival.isBack },
    );
  }
  const { changes, issues } = planChanges(
    project,
    { ...record, ref: { ...record.ref, status }, isClosed: false },
    fields,
    record.projectId ? undefined : findSyncedTexts(lastSynced, project, record),
    isKept ? NEW_NOTE : undefined,
  );
  return decided(
    project,
    decision,
    record,
    tools,
    { ...changes, recordChanges: [...changes.recordChanges, ...statusChange] },
    { issues, isBack: arrival.isBack },
  );
}

function followClosed(
  project: ClosedProject,
  decision: "link" | "update",
  record: SyncRecord,
  tools: RoundTools,
): DecidedRound {
  const { fields } = tools;
  const isMoved = record.projectId !== project.id;
  const moved = isMoved
    ? moveOnly(project, record, fields, isGoalKept(project, record, tools))
    : NO_CHANGES;
  const arrival = arriveAt(project, record, tools);
  const end = planEnd(project, arrival.record, tools);
  const statusChange = toStatus(record, fields, end.status, end.why);
  return decided(
    project,
    decision,
    record,
    tools,
    { ...moved, recordChanges: [...moved.recordChanges, ...statusChange] },
    { ...end, isBack: arrival.isBack },
  );
}

function decided(
  project: Round,
  decision: "link" | "update",
  record: SyncRecord,
  { rounds }: RoundTools,
  changes: Changes,
  {
    endedAt = null,
    isRepeated,
    issues,
    isBack,
  }: Partial<End & { isBack: boolean }> = {},
): DecidedRound {
  const { id, title } = project;
  const { recordChanges } = changes;
  const status = recordChanges.find(({ property }) => property === "status");
  const goal = recordChanges.find(({ property }) => property === "notes");
  const round: RoundChange = {
    of: rounds.repeatingOf(id)!,
    state: isClosedRound(project) ? project.state : "open",
    endedAt,
    before: { projectId: record.projectId, status: record.ref.status },
    status: status?.to ?? record.ref.status,
    ...(isBack ? { isBack: true as const } : {}),
    ...(goal?.why === NEW_NOTE ? { hasNewGoal: true as const } : {}),
    ...(isRepeated && status ? { mayRepeat: true as const } : {}),
  };
  const isAnythingChanged =
    recordChanges.length > 0 || changes.note || changes.tags;
  return {
    decision: {
      project: { id, title },
      decision: isAnythingChanged ? decision : "unchanged",
      record: record.ref,
      why: GOES_ALONG,
      ...changes,
      ...(recordChanges.length ? { round } : {}),
    },
    issues: issues ?? [],
  };
}

function moveOnly(
  { id, notes }: Round,
  record: SyncRecord,
  { id: idField, notes: goalField }: MappedFields,
  isKept: boolean,
): Changes {
  const goal = record.held.notes ?? "";
  const note = cleanText(notes);
  const isReplaced = isKept && note !== "" && !isSameText(note, goal);
  const isSame = goalField !== undefined && isSameText(notes, goal);
  return {
    ...NO_CHANGES,
    recordChanges: [
      {
        field: idField.title,
        property: "id",
        from: record.held.id,
        to: id,
        why: GOES_ALONG,
      },
      ...(isReplaced
        ? [
            {
              field: goalField!.title,
              property: "notes" as const,
              from: record.held.notes,
              to: note,
              why: NEW_NOTE,
            },
          ]
        : []),
    ],
    texts:
      isReplaced || isSame
        ? { note: notes, goal: isReplaced ? note : goal }
        : null,
  };
}

function isGoalKept(
  project: Round,
  record: SyncRecord,
  { rounds, fields, lastSynced }: RoundTools,
): boolean {
  const goal = record.held.notes ?? "";
  const before = rounds.find(record.projectId);
  const isOfSame =
    rounds.repeatingOf(record.projectId) === rounds.repeatingOf(project.id);
  if (!fields.notes || !before || !isOfSame || !cleanText(goal)) return false;
  if (isSameText(before.notes, goal)) return true;
  if (!cleanText(before.notes)) return false;
  const synced = lastSynced.filter(
    ({ projectId, recordId }) =>
      projectId === before.id && String(recordId) === String(record.ref.id),
  );
  return (
    synced.length > 0 &&
    synced.every(
      (last) =>
        isSameText(last.goal, goal) && haveSameWords(last.note, last.goal),
    )
  );
}

function planEnd(
  project: ClosedProject,
  record: SyncRecord,
  tools: RoundTools,
): End {
  const { rounds, fields } = tools;
  const none = { ...NO_END, status: record.ref.status };
  if (project.state !== "completed") return none;
  const endedAt = endOf(project);
  const state = findEnd(project, record, rounds);
  if (state === "written") return { ...none, endedAt };
  const status = completedStatus(project.closedOn);
  if (state === "unknown" || !fields.status.options?.includes(status))
    return { ...none, issues: [askAboutEnd(project, record, state, tools)] };
  const known = rounds.knownOf(project.id, record.ref.id);
  const isFirstSeen = record.projectId === project.id && known.length === 0;
  const isTriedBefore = known.some(
    (one) => one.end === "unclear" && one.endedAt === endedAt,
  );
  return {
    status,
    why: `The round was completed on ${project.closedOn}.`,
    endedAt,
    isRepeated: isFirstSeen || isTriedBefore,
    issues: [],
  };
}

function askAboutEnd(
  project: ClosedProject,
  record: SyncRecord,
  state: ReturnType<typeof findEnd>,
  { rounds, fields }: RoundTools,
): Issue {
  const { status } = record.ref;
  const to = completedStatus(project.closedOn);
  const why =
    state === "unknown"
      ? `A sync tried to set its record to "${to}", and that was never confirmed. The record is at "${status}" now, so someone may have moved it since.`
      : `Its record is not at "${to}".`;
  const round = {
    of: rounds.repeatingOf(project.id)!,
    state: project.state,
    endedAt: endOf(project),
    before: { projectId: record.projectId, status },
    status: to,
  };
  return completedIssue(project, record, fields, { why, round });
}

function toStatus(
  { held, ref }: SyncRecord,
  { status }: MappedFields,
  to: string | null,
  why: string,
): FieldChange[] {
  if (to === null || to === ref.status) return [];
  return [
    { field: status.title, property: "status", from: held.status, to, why },
  ];
}

function withoutOption(
  { id, title }: OpenProject,
  { ref }: SyncRecord,
  { fields, newRoundStatus }: RoundTools,
): DecidedRound {
  const why = `A new round has begun, but the field "${fields.status.title}" has no option "${newRoundStatus}", so record ${ref.id} stays as it is. Add the option in NocoDB, or name another one as "newRoundStatus" in config.json.`;
  const project = { id, title };
  return {
    decision: {
      project,
      decision: "issue",
      record: ref,
      why,
      ...NO_CHANGES,
    },
    issues: [
      raiseIssue({
        kind: "invalid_value",
        project,
        record: ref,
        property: "status",
        value: newRoundStatus,
        why,
      }),
    ],
  };
}

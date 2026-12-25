import type { IgnoreList, SyncedTexts } from "../planning/input.ts";
import type { MappedFields } from "../planning/mapping.ts";
import type { RecordId, RecordRef, RoundToRemember } from "../planning/plan.ts";
import { isClosedStatus } from "../planning/status.ts";
import { cleanText, isSameText } from "../planning/texts.ts";
import type { OpenProject } from "../things/projects.ts";
import type { OpenCreation } from "./journal.ts";
import type { StoredMerge } from "./merges.ts";
import {
  failedWriteIssue,
  type SyncIssue,
  unclearCreationIssue,
} from "./result.ts";
import {
  EMPTY_TASK,
  findRecord,
  type Identified,
  readExpected,
  type Snapshot,
  type Step,
  type Task,
  type TaskTools,
} from "./tasks.ts";
import { textOf } from "./values.ts";

export type InterruptedCreation = OpenCreation & {
  createdSince: OpenProject[];
};

export type UnclearCreation = {
  creation: OpenCreation;
  record: RecordRef;
  suspects: OpenProject[];
};

export type Recovery = {
  tasks: Task[];
  snapshot: Snapshot;
  found: { creation: OpenCreation; id: RecordId }[];
  unclear: UnclearCreation[];
  identified: Map<string, Identified>;
  settled: string[];
  endedMerges: { id: string; event: "finished" | "dropped" }[];
  syncedTexts: SyncedTexts[];
  issues: SyncIssue[];
  blockedProjects: Set<string>;
  blockedRecords: Set<string>;
  rounds: RoundToRemember[];
};

type Unfinished = {
  creations: InterruptedCreation[];
  merges: StoredMerge[];
  ignored: IgnoreList;
};

const NOT_YET_LINKED =
  "Links the two, because an earlier sync stopped after it created one of them.";
const FINISHES_MERGE =
  "Finishes the merge that an earlier sync wrote to one side only.";

export function recover(
  tools: TaskTools,
  { creations, merges, ignored }: Unfinished,
): Recovery {
  const snapshot = structuredClone(tools.snapshot);
  const recovery: Recovery = {
    tasks: [],
    snapshot,
    found: [],
    unclear: [],
    identified: new Map(),
    settled: [],
    endedMerges: [],
    syncedTexts: [],
    issues: [],
    blockedProjects: new Set(),
    blockedRecords: new Set(),
    rounds: [],
  };
  const current: TaskTools = { ...tools, snapshot };
  const ignoredRecords = new Set(ignored.records.map(String));
  for (const creation of creations)
    if (
      ignoredRecords.has(String(creation.change.recordId ?? creation.createdId))
    )
      recovery.settled.push(creation.change.id);
    else if (creation.change.side === "things")
      recoverProject(current, creation, ignored.projects, recovery);
    else recoverRecord(current, creation, recovery);
  for (const merge of merges)
    if (!merge.isFinished) recoverMerge(current, merge, recovery);
  return recovery;
}

function recoverProject(
  tools: TaskTools,
  creation: InterruptedCreation,
  ignoredProjects: string[],
  recovery: Recovery,
): void {
  const { change, createdId, createdSince } = creation;
  const row = findRecord(tools, change.recordId ?? undefined);
  const uuid = row && uuidOf(row, tools.fields);
  if (!row || uuid) {
    const isOurs = createdSince.some(({ id }) => id === uuid);
    if (createdId === undefined && uuid && isOurs)
      recovery.found.push({ creation, id: uuid });
    return void recovery.settled.push(change.id);
  }
  if (createdId === undefined) {
    const suspects = createdSince.filter(
      ({ id }) =>
        !ignoredProjects.includes(id) && !findCarriers(tools, id).length,
    );
    recovery.unclear.push({
      creation,
      record: toRef(row, tools),
      suspects,
    });
    return;
  }
  const projectId = String(createdId);
  if (findCarriers(tools, projectId).length) {
    recovery.blockedRecords.add(String(change.recordId));
    recovery.issues.push(
      failedWriteIssue({
        project: null,
        record: toRef(row, tools),
        why: `An earlier sync created the project ${projectId} in Things for this record, but another record carries its UUID now. No other project is created. Put the right UUID in this record, or add the record to the ignore list.`,
        written: "maybe",
        notTried: [],
      }),
    );
    return;
  }
  planLink(tools, creation, projectId, row, recovery);
}

function recoverRecord(
  tools: TaskTools,
  creation: OpenCreation,
  recovery: Recovery,
): void {
  const { change, createdId } = creation;
  const projectId = change.projectId!;
  const [carrier, ...others] = findCarriers(tools, projectId);
  const isOurs = carrier && isAsSent(carrier, change.new);
  if (isOurs && !others.length && createdId === undefined)
    recovery.found.push({
      creation,
      id: carrier[tools.primaryKey] as RecordId,
    });
  const row = findRecord(tools, createdId);
  if (carrier || !row || uuidOf(row, tools.fields))
    return void recovery.settled.push(change.id);
  planLink(tools, creation, projectId, row, recovery);
}

function isAsSent(
  row: Record<string, unknown>,
  sent: Record<string, unknown>,
): boolean {
  const sorted = (value: unknown) =>
    cleanText(textOf(value)).split(",").toSorted().join(",");
  return Object.entries(sent).every(
    ([field, value]) => sorted(row[field]) === sorted(value),
  );
}

function planLink(
  tools: TaskTools,
  { change }: OpenCreation,
  projectId: string,
  row: Record<string, unknown>,
  recovery: Recovery,
): void {
  const { fields, primaryKey, snapshot } = tools;
  const recordId = row[primaryKey] as RecordId;
  if (isClosedStatus(textOf(row[fields.status.title]) || null)) {
    recovery.blockedProjects.add(projectId);
    recovery.issues.push(
      failedWriteIssue({
        project: { id: projectId, title: change.title },
        record: toRef(row, tools),
        why: "An earlier sync stopped before it linked this project and this record, and the record is closed now. Neither is changed, and no other record is created. Put the UUID of the project in the record, or add the record to the ignore list.",
        written: "maybe",
        notTried: [],
      }),
    );
    return;
  }
  const { open, closed, setAside } = snapshot.things;
  const project = [...open, ...closed, ...setAside].find(
    ({ id }) => id === projectId,
  );
  const from = (row[fields.id.title] ?? null) as string | null;
  if (fields.notes) {
    const goalField = fields.notes.title;
    const isProjectNew = change.side === "things";
    const sent = textOf(change.new[isProjectNew ? "notes" : goalField]);
    const note = snapshot.things.open.find(({ id }) => id === projectId)?.notes;
    const saved = isProjectNew ? note : textOf(row[goalField]);
    if (saved !== undefined && isSameText(saved, sent))
      recovery.syncedTexts.push({
        projectId,
        recordId,
        note: sent,
        goal: sent,
      });
  }
  recovery.tasks.push({
    ...EMPTY_TASK,
    countsAs: "finished",
    project: { id: projectId, title: project?.title ?? change.title },
    record: toRef(row, tools),
    expected: readExpected(tools, recordId),
    steps: [
      {
        kind: "update record",
        changes: [
          {
            field: fields.id.title,
            property: "id",
            from,
            to: projectId,
            why: NOT_YET_LINKED,
          },
        ],
      },
    ],
    settlesCreation: change.id,
  });
  row[fields.id.title] = projectId;
}

function recoverMerge(
  tools: TaskTools,
  { id, issue }: StoredMerge,
  recovery: Recovery,
): void {
  const { fields, snapshot, isTrial } = tools;
  const project = snapshot.things.open.find(
    (one) => one.id === issue.project.id,
  );
  const row = findRecord(tools, issue.record?.id);
  if (!fields.notes || !project || !row) return;
  const goalField = fields.notes.title;
  const goal = textOf(row[goalField]);
  const { merged } = issue;
  const isGoalMerged = isSameText(goal, merged);
  const isNoteMerged = isSameText(project.notes, merged);
  const isGoalOriginal = goal === issue.goal;
  const isNoteOriginal = project.notes === issue.note;
  if (isGoalOriginal && !isNoteMerged)
    return void recovery.endedMerges.push({ id, event: "dropped" });
  const isHalfDone =
    (isGoalMerged && isNoteOriginal) || (isNoteMerged && isGoalOriginal);
  const isAllDone = isGoalMerged && (isNoteMerged || isTrial);
  if (isAllDone || !isHalfDone)
    return void recovery.endedMerges.push({ id, event: "finished" });
  if (uuidOf(row, fields) !== project.id) return;
  if (isClosedStatus(textOf(row[fields.status.title]) || null)) return;

  const step: Step = isGoalMerged
    ? {
        kind: "write note",
        from: project.notes,
        to: merged,
        why: FINISHES_MERGE,
      }
    : {
        kind: "update record",
        changes: [
          {
            field: goalField,
            property: "notes",
            from: (row[goalField] ?? null) as string | null,
            to: merged,
            why: FINISHES_MERGE,
          },
        ],
      };
  recovery.tasks.push({
    ...EMPTY_TASK,
    countsAs: "finished",
    project: { id: project.id, title: project.title },
    record: toRef(row, tools),
    expected: readExpected(tools, issue.record?.id),
    steps: [step],
    texts: { note: project.notes, goal },
    finishesMerge: id,
  });
  if (isGoalMerged) project.notes = merged;
  else row[goalField] = merged;
}

export function settleUnclear(
  recovery: Recovery,
  links: { projectId: string; recordId: RecordId }[],
): void {
  const { unclear, settled, issues, blockedProjects, blockedRecords } =
    recovery;
  const linked = new Map(
    links.map(({ projectId, recordId }) => [String(recordId), projectId]),
  );
  const certain = findCertain(unclear, linked);
  for (const one of unclear) {
    const { creation, record, suspects } = one;
    const recordId = String(record.id);
    const isSuspect = certain.has(recordId);
    const claimed = [...certain.values()];
    const left = suspects.filter(({ id }) => !claimed.includes(id));
    if (isSuspect || (!left.length && linked.has(recordId))) {
      recovery.identified.set(recordId, { creation, isSuspect });
      continue;
    }
    if (!left.length) {
      settled.push(creation.change.id);
      continue;
    }
    blockedRecords.add(recordId);
    left.forEach(({ id }) => blockedProjects.add(id));
    issues.push(
      unclearCreationIssue(
        record,
        left.map(({ id, title }) => ({ id, title })),
      ),
    );
  }
}

function findCertain(
  unclear: UnclearCreation[],
  linked: ReadonlyMap<string, string>,
): Map<string, string> {
  let open = unclear.filter(({ record, suspects }) =>
    suspects.some(({ id }) => id === linked.get(String(record.id))),
  );
  for (;;) {
    const certain = new Map(
      open.map(({ record }) => [
        String(record.id),
        linked.get(String(record.id))!,
      ]),
    );
    const claimed = new Set(certain.values());
    const left = open.filter(({ suspects }) =>
      suspects.every(({ id }) => claimed.has(id)),
    );
    if (left.length === open.length) return certain;
    open = left;
  }
}

function findCarriers(
  { snapshot, fields }: TaskTools,
  projectId: string,
): Record<string, unknown>[] {
  return snapshot.records.filter((row) => uuidOf(row, fields) === projectId);
}

function uuidOf(row: Record<string, unknown>, { id }: MappedFields): string {
  return cleanText(textOf(row[id.title]));
}

function toRef(
  row: Record<string, unknown>,
  { fields, primaryKey }: TaskTools,
) {
  return {
    id: row[primaryKey] as RecordId,
    title: cleanText(textOf(row[fields.title.title])),
    status: cleanText(textOf(row[fields.status.title])) || null,
  };
}

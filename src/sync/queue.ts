import { findPassedOver, sameProjectIn } from "../planning/choice.ts";
import type { Candidate, RecordId, RecordRef } from "../planning/plan.ts";
import { isClosedStatus } from "../planning/status.ts";
import { cleanText, isSameText } from "../planning/texts.ts";
import type { Chooser } from "./choices.ts";
import type { Facts } from "./issue-ids.ts";
import { existsIn, listIssues, splitDeferred } from "./issue-list.ts";
import type { TakeStamp } from "./journal.ts";
import {
  prepare,
  type Prepared,
  readBothSides,
  type SyncParts,
} from "./pass.ts";
import {
  type MergeIssue,
  type SyncIssue,
  type WriteFailedIssue,
} from "./result.ts";
import { tasksToRetry } from "./retry.ts";
import type { Listing, RunRecords } from "./run-records.ts";
import {
  findProject,
  findRecord,
  isMerge,
  readExpected,
  type Snapshot,
  type Step,
} from "./tasks.ts";
import { textOf } from "./values.ts";

export type Situation = {
  snapshot: Snapshot;
  prepared: Prepared;
  issues: SyncIssue[];
};

export type QueuedIssue = {
  id: string;
  issue: SyncIssue;
  facts: Facts;
  question: string | null;
};

export type Queue = Situation & {
  open: QueuedIssue[];
  deferred: QueuedIssue[];
  listing: Listing;
};

const ONLY_FAILED = "write_failed:";
const HASH_LENGTH = 16;
const ONLY_IN_GOAL = "The trial is on, so only the Goal holds the merged text.";
const DIFFER_IN_TRIAL =
  "The note and the Goal were merged into the Goal, and the project or its record was changed since, so the text can not be replaced now.";
const DIFFER_AGAIN =
  "The note and the Goal were merged, and one of them was edited since. The next sync brings them together, so the text can not be replaced now.";

export async function examine(
  parts: SyncParts,
  failures: WriteFailedIssue[] = [],
): Promise<Situation> {
  const snapshot = await readBothSides(parts);
  const prepared = await prepare(parts, snapshot, {
    onlyProject: null,
    syncsStatus: parts.records.lastRun()?.syncsStatus ?? true,
  });
  const { plan, recovery } = prepared;
  const raised = [...plan.issues, ...recovery.issues];
  const neverWritten = new Set(
    recovery.endedMerges
      .filter(({ event }) => event === "dropped")
      .map(({ id }) => id),
  );
  const issues = listIssues(
    parts,
    prepared,
    existsIn(snapshot, parts.table),
    [...raised, ...findStillFailed(parts, prepared, raised, failures)],
    false,
  ).filter(({ key }) => !neverWritten.has(key));
  return {
    snapshot,
    prepared,
    issues: issues.map((issue) => withCurrentNames(issue, prepared)),
  };
}

export async function readQueue(
  parts: SyncParts,
  by: Chooser,
  stamp: TakeStamp,
  failures: WriteFailedIssue[] = [],
): Promise<Queue> {
  const { ids, choices } = parts.records;
  const situation = await examine(parts, failures);
  const listing = splitDeferred(situation.issues, parts.decisions);
  const { issues, deferred } = listing;
  const listed = [
    ...issues.map((issue) => ({ issue, question: null })),
    ...deferred,
  ];
  await ids.nameAll(
    listed.map(({ issue }) => issue.key),
    stamp,
  );
  const queued: QueuedIssue[] = [];
  for (const { issue, question } of listed) {
    const id = ids.idOf(issue.key)!;
    const { prepared } = situation;
    const isFailure = issue.kind === "write_failed";
    const retry = isFailure
      ? findRetry(parts.records, prepared, issue)
      : undefined;
    const isOnlyForOwner =
      retry?.length === 0 || (by === "agent" && choices.hasFailed(id));
    const narrowed = narrow(issue, prepared, isOnlyForOwner);
    const offered = by === "agent" ? withoutIgnoring(narrowed) : narrowed;
    const facts = await describeFacts(offered, prepared, retry);
    queued.push({ id, issue: offered, question, facts });
  }
  queued.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  return {
    ...situation,
    listing,
    open: queued.filter(({ question }) => question === null),
    deferred: queued.filter(({ question }) => question !== null),
  };
}

export function passedOverBy(
  { input }: Prepared,
  issue: SyncIssue,
  candidate: Candidate,
): RecordRef[] {
  if (!issue.project) return [];
  return findPassedOver(input, candidate, issue.project);
}

export function carriersOf({ tools }: Prepared, projectId: string): RecordId[] {
  const { snapshot, fields, primaryKey } = tools;
  return snapshot.records
    .filter((row) => cleanText(textOf(row[fields.id.title])) === projectId)
    .map((row) => row[primaryKey] as RecordId);
}

export function carriersOfRounds(
  { tools, input }: Prepared,
  projectId: string,
): RecordId[] {
  const { snapshot, fields, primaryKey } = tools;
  const isSameProject = sameProjectIn(input);
  return snapshot.records
    .filter((row) =>
      isSameProject(cleanText(textOf(row[fields.id.title])), projectId),
    )
    .map((row) => row[primaryKey] as RecordId);
}

function findStillFailed(
  { records }: SyncParts,
  prepared: Prepared,
  raised: SyncIssue[],
  failures: WriteFailedIssue[],
): SyncIssue[] {
  const latest = new Map<string, SyncIssue>();
  for (const key of records.ids.openKeys()) {
    const failure = key.startsWith(ONLY_FAILED) && records.lastFailure(key);
    if (failure) latest.set(key, failure);
  }
  for (const failure of failures) latest.set(failure.key, failure);
  const known = new Set(raised.map(({ key }) => key));
  return [...latest.values()].filter(
    (issue) =>
      !known.has(issue.key) && findRetry(records, prepared, issue).length,
  );
}

function findRetry(
  records: RunRecords,
  prepared: Prepared,
  issue: SyncIssue,
): Step[] {
  const tasks = tasksToRetry(records, prepared, {
    project: issue.project,
    record: issue.record ?? null,
  });
  return tasks?.flatMap(({ steps }) => steps) ?? [];
}

function withCurrentNames(issue: SyncIssue, { tools }: Prepared): SyncIssue {
  if (!isMerge(issue)) return issue;
  const { title, status } = tools.fields;
  const { project, record } = issue;
  const now = findProject(tools.snapshot, project.id);
  const row = findRecord(tools, record?.id);
  return {
    ...issue,
    project: { ...project, title: now?.title ?? project.title },
    ...(row && record
      ? {
          record: {
            ...record,
            title: cleanText(textOf(row[title.title])),
            status: cleanText(textOf(row[status.title])) || null,
          },
        }
      : {}),
  };
}

function narrow(
  issue: SyncIssue,
  prepared: Prepared,
  isOnlyForOwner: boolean,
): SyncIssue {
  const current = isMerge(issue) ? withCurrentText(issue, prepared) : issue;
  const { blockedProjects, blockedRecords } = prepared.recovery;
  const isInDoubt =
    blockedProjects.has(issue.project?.id ?? "") ||
    issue.candidates.some(({ record }) =>
      blockedRecords.has(String(record.id)),
    );
  if (issue.kind !== "unclear_creation" && !isOnlyForOwner && !isInDoubt)
    return current;
  return { ...current, allowed: ["defer"] };
}

function withoutIgnoring(issue: SyncIssue): SyncIssue {
  if (issue.kind !== "project_completed" || !issue.isRound) return issue;
  return { ...issue, allowed: issue.allowed.filter((one) => one !== "ignore") };
}

function withCurrentText(issue: MergeIssue, prepared: Prepared): MergeIssue {
  const { tools } = prepared;
  const { notes, status } = tools.fields;
  const project = tools.snapshot.things.open.find(
    ({ id }) => id === issue.project.id,
  );
  const row = findRecord(tools, issue.record?.id);
  const goal = notes && row ? textOf(row[notes.title]) : undefined;
  const isPair =
    project !== undefined &&
    goal !== undefined &&
    carriersOf(prepared, project.id).some(
      (id) => String(id) === String(issue.record?.id),
    ) &&
    !isClosedStatus(textOf(row![status.title]) || null);
  const wanted = tools.isTrial ? issue.note : goal;
  if (isPair && isSameText(project.notes, wanted!))
    return {
      ...issue,
      merged: cleanText(goal),
      ...(tools.isTrial ? { why: `${issue.why} ${ONLY_IN_GOAL}` } : {}),
    };
  const allowed = issue.allowed.filter((one) => one !== "text");
  return {
    ...issue,
    allowed,
    why: tools.isTrial ? DIFFER_IN_TRIAL : DIFFER_AGAIN,
  };
}

export async function describeFacts(
  issue: SyncIssue,
  prepared: Prepared,
  retry: Step[] | undefined,
): Promise<Facts> {
  const { tools } = prepared;
  const { candidates, record, project } = issue;
  const named = [
    ...candidates.flatMap((one) => [
      one.record,
      ...passedOverBy(prepared, issue, one),
    ]),
    ...(record ? [record] : []),
  ];
  const facts: Record<string, unknown> = {
    issue: whatIsAsked(issue),
    ...(project
      ? { "the project in Things": findProject(tools.snapshot, project.id) }
      : {}),
  };
  if (retry) facts["what a retry does"] = retry;
  for (const { id } of named) facts[`record ${id}`] = readExpected(tools, id);
  const hashed = Object.entries(facts).map(async ([name, value]) => [
    name,
    await hash(value),
  ]);
  return Object.fromEntries(await Promise.all(hashed)) as Facts;
}

function whatIsAsked(issue: SyncIssue): unknown {
  const { kind, candidates } = issue;
  return {
    kind,
    candidates: candidates.map(
      ({ record, holder, canLink, clears, asRound }) => ({
        id: record.id,
        holder,
        canLink,
        clears: clears.map(({ id }) => id),
        ...(asRound ? { asRound } : {}),
      }),
    ),
    ...("otherProjects" in issue ? { others: issue.otherProjects } : {}),
    ...("proposal" in issue ? { proposal: issue.proposal } : {}),
    ...("projects" in issue ? { projects: issue.projects } : {}),
    ...("value" in issue ? { value: issue.value } : {}),
    ...("merged" in issue ? { merged: issue.merged } : {}),
  };
}

export async function hash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value ?? null));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(digest).toHex().slice(0, HASH_LENGTH);
}

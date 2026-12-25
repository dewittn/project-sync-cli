import type { Candidate, RecordId, Resolution } from "../planning/plan.ts";
import { cleanText } from "../planning/texts.ts";
import type { Choice, Chooser } from "./choices.ts";
import { finishChoice, finishOpenChoices } from "./finish-choice.ts";
import { findMissing } from "./missing-facts.ts";
import { readOwnerLines } from "./owner-lines.ts";
import type { SyncParts } from "./pass.ts";
import {
  passedOverBy,
  type Queue,
  type QueuedIssue,
  readQueue,
} from "./queue.ts";
import type { FinishedChoice } from "./result.ts";
import type { Run } from "./run-records.ts";
import { findProject, readExpected } from "./tasks.ts";

export type AskedChoice = {
  resolution: Resolution;
  recordId: RecordId | null;
  reason: string | null;
  question: string | null;
  text: string | null;
};

export type Refusal =
  | {
      kind: "not open";
      issueId: string | null;
      wasGiven: boolean;
      isDeferred: boolean;
      earlier: FinishedChoice | null;
    }
  | { kind: "changed"; facts: string[]; isNew: boolean }
  | { kind: "not allowed"; why: string };

export type CheckChoice = (
  issue: QueuedIssue,
) => { asked: AskedChoice } | { refusal: string };

export type Settled = {
  queue: Queue;
  finished: FinishedChoice[];
  chosen: FinishedChoice | null;
  refusal: Refusal | null;
  shown: QueuedIssue | undefined;
  added: QueuedIssue[];
};

type Request = {
  issueId: string | null;
  by: Chooser;
  syncsStatus: boolean;
  check: CheckChoice;
  isRepeated: (choice: Choice) => boolean;
};

export async function settleIssue(
  parts: SyncParts,
  run: Run,
  request: Request,
): Promise<Settled> {
  const { records } = parts;
  const { by, issueId } = request;
  const {
    parts: current,
    finished,
    failures,
  } = await finishOpenChoices(parts, run);
  const queue = await readQueue(current, by, run.stamp, failures);
  const [first] = queue.open;
  const base = { queue, finished, chosen: null, refusal: null, added: [] };
  const resumed = finished.find(
    ({ choice }) =>
      choice.issueId === issueId &&
      by === choice.by &&
      request.isRepeated(choice),
  );
  if (resumed) return { ...base, chosen: resumed, shown: first };

  const issue = findIssue(queue, issueId, by);
  if (!issue) {
    const last =
      issueId === null ? undefined : records.choices.lastAbout(issueId);
    const earlier = last?.end ? { ...last, end: last.end } : null;
    const wasGiven = issueId !== null && records.ids.wasGiven(issueId);
    const isDeferred = queue.deferred.some(({ id }) => id === issueId);
    const refusal = {
      kind: "not open",
      issueId,
      wasGiven,
      isDeferred,
      earlier,
    } as const;
    return { ...base, refusal, shown: first };
  }
  const changed = findChanges(records.ids.shown(issue.id), issue.facts);
  if (changed) return { ...base, refusal: changed, shown: issue };
  const checked = request.check(issue);
  if ("refusal" in checked) {
    const refusal = { kind: "not allowed", why: checked.refusal } as const;
    return { ...base, refusal, shown: issue };
  }

  const choice = describeChoice(queue, issue, checked.asked, request, current);
  const stored = await records.choices.save(choice, run.stamp);
  const done = await finishChoice(current, stored, run, queue);
  const chosen = { ...stored, end: done.end };
  const next = await readQueue(done.parts, by, run.stamp, [
    ...failures,
    ...done.failures,
  ]);
  const known = new Set([...queue.open, ...queue.deferred].map(({ id }) => id));
  return {
    ...base,
    queue: next,
    chosen,
    shown: next.open[0],
    added: next.open.filter(({ id }) => !known.has(id)),
  };
}

function findIssue(
  { open, deferred }: Queue,
  issueId: string | null,
  by: Chooser,
): QueuedIssue | undefined {
  const within = by === "person" ? [...open, ...deferred] : open;
  return within.find(({ id }) => id === issueId);
}

function findChanges(
  shown: Record<string, string> | undefined,
  now: Record<string, string>,
): Refusal | undefined {
  if (!shown) return { kind: "changed", facts: [], isNew: true };
  const names = new Set([...Object.keys(shown), ...Object.keys(now)]);
  const facts = [...names].filter((name) => shown[name] !== now[name]);
  return facts.length ? { kind: "changed", facts, isNew: false } : undefined;
}

function describeChoice(
  { prepared }: Queue,
  { id, issue, facts }: QueuedIssue,
  asked: AskedChoice,
  { by, syncsStatus }: Request,
  { decisions }: SyncParts,
): Choice {
  const { recordId, ...words } = asked;
  const { tools } = prepared;
  const { project } = issue;
  const candidate = issue.candidates.find(
    ({ record }) => String(record.id) === String(recordId),
  );
  const record = candidate?.record ?? issue.record ?? null;
  const about = { key: issue.key, kind: issue.kind };
  const { clears, passedOver } = findOthers(prepared, issue, candidate);
  const ignored = new Set(decisions.ignored.records.map(String));
  return {
    issueId: id,
    issue: about,
    by,
    ...words,
    project,
    record,
    before: {
      project: (project && findProject(tools.snapshot, project.id)) ?? null,
      record: record ? readExpected(tools, record.id) : null,
    },
    clears: clears.map((one) => ({
      record: one,
      old: readExpected(tools, one.id),
    })),
    passedOver,
    ignores: {
      projects: asked.resolution === "ignore" && project ? [project.id] : [],
      records: [...clears, ...passedOver]
        .map((one) => one.id)
        .filter((one) => !ignored.has(String(one))),
    },
    proposal: issue.kind === "project_completed" ? issue.proposal : null,
    missing:
      issue.kind === "notes_merged" && asked.text !== null
        ? findMissing(cleanText(issue.merged), asked.text)
        : [],
    facts,
    syncsStatus,
    ownerLines: readOwnerLines(decisions, { issue: about, project, record }),
  };
}

function findOthers(
  prepared: Queue["prepared"],
  issue: QueuedIssue["issue"],
  candidate: Candidate | undefined,
) {
  if (!candidate) return { clears: [], passedOver: [] };
  return {
    clears: candidate.clears,
    passedOver: passedOverBy(prepared, issue, candidate),
  };
}

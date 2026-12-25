import type { Table } from "../nocodb/table.ts";
import { sameProjectIn } from "../planning/choice.ts";
import type { RecordId } from "../planning/plan.ts";
import { cleanText } from "../planning/texts.ts";
import type { Decisions } from "./decisions.ts";
import { pairOf } from "./merges.ts";
import type { Prepared, SyncParts } from "./pass.ts";
import type { SyncIssue, SyncResult } from "./result.ts";
import type { RunScope } from "./run-records.ts";
import { findRecord, isMerge, type Snapshot } from "./tasks.ts";
import { isSameId, textOf } from "./values.ts";

export function listIssues(
  { records, decisions }: SyncParts,
  prepared: Prepared,
  exists: ReturnType<typeof existsIn>,
  raised: SyncIssue[],
  isDryRun: boolean,
): SyncIssue[] {
  const { reviewedMerges } = decisions;
  const { ignored } = prepared;
  const planned = isDryRun ? raised.filter(isMerge) : [];
  const plannedPairs = new Set(planned.map(pairOf));
  const waiting = records.merges
    .latest()
    .filter(
      (merge) =>
        !reviewedMerges.has(merge.id) && !records.rounds.hasLeftSince(merge),
    )
    .map(({ issue }) => issue)
    .filter((issue) => !plannedPairs.has(pairOf(issue)))
    .filter(
      ({ project, record }) =>
        !ignored.projects.includes(project.id) &&
        exists.projectOutsideTrash(project.id) &&
        exists.record(record?.id) &&
        !isWithAnotherRound(prepared, project.id, record?.id),
    );
  const others = raised.filter(
    (issue) =>
      !isMerge(issue) &&
      (issue.kind === "write_failed" ||
        issue.kind === "unclear_creation" ||
        !ignored.projects.includes(issue.project.id)),
  );
  return [...others, ...planned, ...waiting];
}

function isWithAnotherRound(
  { input, tools, plan }: Prepared,
  projectId: string,
  recordId: RecordId | undefined,
): boolean {
  const row = findRecord(tools, recordId);
  const next = plan.projects.find(
    ({ record, round }) => round && isSameId(record?.id, recordId),
  );
  const carried =
    next?.project.id ?? cleanText(textOf(row?.[tools.fields.id.title]));
  return carried !== projectId && sameProjectIn(input)(carried, projectId);
}

export function concerns(
  issue: SyncIssue,
  { onlyProject }: RunScope,
  recordId: RecordId | undefined,
): boolean {
  if (onlyProject === null || issue.project?.id === onlyProject) return true;
  if (issue.kind !== "unclear_creation") return false;
  return (
    issue.projects.some(({ id }) => id === onlyProject) ||
    String(issue.record.id) === String(recordId)
  );
}

export function existsIn({ things, records }: Snapshot, table: Table) {
  const { open, closed, setAside } = things;
  const projects = new Set(
    [...open, ...closed, ...setAside].map(({ id }) => id),
  );
  const trashed = new Set(
    setAside.filter(({ reason }) => reason === "trashed").map(({ id }) => id),
  );
  const known = new Set(records.map((row) => String(table.idOf(row))));
  return {
    project: (id: string) => projects.has(id),
    projectOutsideTrash: (id: string) => projects.has(id) && !trashed.has(id),
    record: (id: RecordId | undefined) => known.has(String(id)),
  };
}

export function findUnknown(
  { decisions, records }: SyncParts,
  exists: ReturnType<typeof existsIn>,
  issues: SyncIssue[],
  isPartial: boolean,
): string[] {
  const { ignored, deferred, reviewedMerges } = decisions;
  const keys = new Set(issues.map(({ key }) => key));
  const isUntested = (key: string) =>
    isPartial && key.startsWith("write_failed:");
  return [
    ...ignored.projects
      .filter((id) => !exists.project(id))
      .map((id) => `project ${id}`),
    ...ignored.records
      .filter((id) => !exists.record(id))
      .map((id) => `record ${id}`),
    ...[...deferred.keys()]
      .filter((key) => !keys.has(key) && !isUntested(key))
      .map((key) => `deferred ${key}`),
    ...[...reviewedMerges]
      .filter((key) => !records.merges.has(key))
      .map((key) => `reviewed ${key}`),
  ];
}

export function splitDeferred(
  issues: SyncIssue[],
  { deferred }: Decisions,
): Pick<SyncResult, "issues" | "deferred"> {
  return {
    issues: issues.filter(({ key }) => !deferred.has(key)),
    deferred: issues.flatMap((issue) => {
      const question = deferred.get(issue.key);
      return question === undefined ? [] : [{ issue, question }];
    }),
  };
}

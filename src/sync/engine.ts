import { describeError, Failure } from "../failure.ts";
import type { Table } from "../nocodb/table.ts";
import type { PlanningLimits, SyncedTexts } from "../planning/input.ts";
import { makePlan } from "../planning/make-plan.ts";
import { resolveMapping } from "../planning/mapping.ts";
import type { Plan, PlanReport, RecordId } from "../planning/plan.ts";
import type { FieldMappings } from "../settings/config.ts";
import type { ThingsSource } from "../things/things.ts";
import { carryOut, type TaskOutcome } from "./carry-out.ts";
import type { Decisions } from "./decisions.ts";
import { RecordWriter } from "./record-writer.ts";
import {
  type InterruptedCreation,
  recover,
  type Recovery,
  settleUnclear,
} from "./recovery.ts";
import { pairOf } from "./merges.ts";
import {
  type Counts,
  failedWriteIssue,
  type SyncIssue,
  type SyncResult,
  type WriteFailedIssue,
} from "./result.ts";
import type { Clock, Run, RunRecords, RunScope } from "./run-records.ts";
import {
  describeStep,
  isMerge,
  type Snapshot,
  type Task,
  toTasks,
} from "./tasks.ts";

export type SyncParts = {
  things: ThingsSource;
  table: Table;
  records: RunRecords;
  decisions: Decisions;
  fieldMappings: FieldMappings;
  limits: PlanningLimits;
  clock?: Clock;
  stopIfAsked?: () => void;
};

type Prepared = { plan: Plan; recovery: Recovery; tasks: Task[] };
type Carried = Pick<SyncResult, "counts" | "changes" | "alsoChanged"> & {
  failures: WriteFailedIssue[];
};

export class StoppedError extends Failure {
  override name = "StoppedError";
  override readonly cause: unknown;
  readonly failures: WriteFailedIssue[];

  constructor(cause: unknown, failures: WriteFailedIssue[]) {
    super(describeError(cause).message);
    this.cause = cause;
    this.failures = failures;
  }
}

const BEFORE_CREATION_MS = 2_000;
const NOT_TRIED = "The other changes for it were not tried.";

export function planSync(
  parts: SyncParts,
  scope: RunScope,
): Promise<SyncResult> {
  return sync(parts, scope);
}

export async function runSync(
  parts: SyncParts,
  scope: RunScope,
  run: Run,
): Promise<SyncResult> {
  const result = await sync(parts, scope, run);
  await run.finish(result);
  return result;
}

async function sync(
  parts: SyncParts,
  scope: RunScope,
  run?: Run,
): Promise<SyncResult> {
  const { clock = () => new Date() } = parts;
  const startedAt = clock().toISOString();
  const snapshot = await readBothSides(parts);
  checkOnlyProject(snapshot, scope);
  const prepared = await prepare(parts, snapshot, scope);
  const carried = run
    ? await carryOutAll(parts, snapshot, prepared, run)
    : describeAll(prepared.tasks);
  const { plan, recovery } = prepared;
  const { failures, ...rest } = carried;
  const exists = existsIn(snapshot, parts.table);
  const listed = listIssues(
    parts,
    exists,
    [...plan.issues, ...recovery.issues, ...failures],
    !run,
  );
  const recordOfProject = plan.projects.find(
    ({ project }) => project.id === scope.onlyProject,
  )?.record;
  const shown = listed.filter((issue) =>
    concerns(issue, scope, recordOfProject?.id),
  );
  return {
    runId: run?.id ?? null,
    startedAt,
    finishedAt: clock().toISOString(),
    isDryRun: !run,
    ...scope,
    ...rest,
    ...splitDeferred(shown, parts.decisions),
    report: narrowReport(plan.report, scope),
    unknownDecisions: findUnknown(
      parts,
      exists,
      listed,
      !run || scope.onlyProject !== null,
    ),
  };
}

async function readBothSides({
  things,
  table,
}: Pick<SyncParts, "things" | "table">): Promise<Snapshot> {
  const records = await reading("NocoDB", () => table.readAll());
  const projects = await reading("Things", () => things.readProjects());
  const all = [...projects.open, ...projects.closed, ...projects.setAside];
  const holder = all.find((project) => table.holdsToken(project));
  if (holder)
    throw new Failure(
      `The project ${holder.id} in Things holds the NocoDB token in its title, note or tags, so nothing was changed. Remove it there.`,
    );
  return { records, things: projects };
}

export async function reading<T>(
  side: string,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    throw new ReadFailure(side, error);
  }
}

class ReadFailure extends Failure {
  override name = "ReadFailure";
  readonly #details: Record<string, unknown>;

  constructor(side: string, { message, details }: Failure) {
    super(
      `${side} could not be read, so nothing was changed. ${message.replace(/\s+/g, " ")}`,
    );
    this.#details = details;
  }

  override get details(): Record<string, unknown> {
    return this.#details;
  }
}

function checkOnlyProject(
  { things }: Snapshot,
  { onlyProject }: RunScope,
): void {
  if (onlyProject === null) return;
  const { open, closed, setAside } = things;
  if ([...open, ...closed, ...setAside].some(({ id }) => id === onlyProject))
    return;
  throw new Failure(
    "Things has no project with the UUID given with --uuid, so nothing was changed.",
  );
}

async function prepare(
  parts: SyncParts,
  snapshot: Snapshot,
  scope: RunScope,
): Promise<Prepared> {
  const { table, records, decisions, fieldMappings, limits } = parts;
  const { shape } = table;
  const fields = resolveMapping(shape, fieldMappings);
  const tools = { snapshot, fields, primaryKey: shape.primaryKey };
  const recovery = recover(tools, {
    creations: await findInterrupted(parts),
    merges: records.merges.latest(),
    ignored: decisions.ignored,
  });
  const known = records.syncedTexts();
  recovery.syncedTexts = withoutKnown(recovery.syncedTexts, known);
  const input = {
    things: recovery.snapshot.things,
    table: shape,
    records: recovery.snapshot.records,
    fieldMappings,
    ignored: decisions.ignored,
    lastSynced: [...known, ...recovery.syncedTexts],
    recordsInDoubt: [],
    limits,
  };
  settleUnclear(recovery, findLinks(makePlan(input), scope));
  const plan = makePlan({
    ...input,
    recordsInDoubt: [...recovery.blockedRecords],
  });
  const planned = toTasks(
    plan,
    { ...tools, snapshot: recovery.snapshot },
    { ...scope, ...recovery },
  );
  const recovered = recovery.tasks.filter(
    ({ project }) => !scope.onlyProject || project?.id === scope.onlyProject,
  );
  return { plan, recovery, tasks: [...recovered, ...planned] };
}

function withoutKnown(
  pairs: SyncedTexts[],
  known: SyncedTexts[],
): SyncedTexts[] {
  return pairs.filter(
    ({ projectId, recordId }) =>
      !known.some(
        (pair) =>
          pair.projectId === projectId &&
          String(pair.recordId) === String(recordId),
      ),
  );
}

async function findInterrupted({
  things,
  records,
}: SyncParts): Promise<InterruptedCreation[]> {
  const { journal } = records;
  const known = journal.createdProjectIds();
  const interrupted: InterruptedCreation[] = [];
  for (const creation of journal.openCreations()) {
    const isUnclear =
      creation.change.side === "things" && creation.createdId === undefined;
    const start = new Date(
      Date.parse(creation.change.time) - BEFORE_CREATION_MS,
    );
    const since = isUnclear
      ? await reading("Things", () => things.readCreatedSince(start))
      : [];
    interrupted.push({
      ...creation,
      createdSince: since.filter(({ id }) => !known.has(id)),
    });
  }
  return interrupted;
}

function findLinks({ projects }: Plan, { onlyProject }: RunScope) {
  return projects.flatMap(({ project, record, decision }) =>
    decision === "link" && (!onlyProject || project.id === onlyProject)
      ? [{ projectId: project.id, recordId: record!.id }]
      : [],
  );
}

async function carryOutAll(
  { things, table, fieldMappings, stopIfAsked = () => {} }: SyncParts,
  snapshot: Snapshot,
  { recovery, tasks }: Prepared,
  run: Run,
): Promise<Carried> {
  await noteWhatWasFound(recovery, run);
  const fields = resolveMapping(table.shape, fieldMappings);
  const writer = new RecordWriter(table, fields, snapshot.records);
  const tools = { things, writer, run, fields };
  const carried = emptyCarried();
  const failures = new Map<string, WriteFailedIssue>();
  const failed = new Set<string>();
  try {
    for (const task of tasks) {
      stopIfAsked();
      const subjects = [
        task.project?.id,
        task.record && `#${task.record.id}`,
      ].filter((subject) => subject !== null && subject !== undefined);
      const wasStopped = subjects.some((subject) => failed.has(subject));
      const outcome = wasStopped ? notTried(task) : await carryOut(task, tools);
      carried.changes.push(...outcome.changes);
      carried.alsoChanged.push(...outcome.alsoChanged);
      if (!wasStopped)
        carried.counts[outcome.problems.length ? "failed" : task.countsAs]++;
      if (outcome.problems.length && task.countsAs === "finished")
        subjects.forEach((subject) => failed.add(subject));
      addFailure(failures, outcome);
    }
  } catch (error) {
    throw new StoppedError(error, [...failures.values()]);
  }
  return { ...carried, failures: [...failures.values()] };
}

async function noteWhatWasFound(recovery: Recovery, run: Run): Promise<void> {
  const { journal, merges } = run.records;
  for (const { creation, id } of recovery.found)
    await journal.addCreated(creation, id, run.stamp);
  for (const pair of recovery.syncedTexts) await run.remember(pair);
  for (const id of recovery.settled) await journal.settle(id, run.stamp);
  for (const { id, event } of recovery.endedMerges)
    await merges.end(id, event, run.stamp);
}

function notTried(task: Task): TaskOutcome {
  const { project, record } = task;
  return {
    project,
    record,
    changes: [],
    problems: [],
    notTried: task.steps.map((step) => describeStep(task, step)),
    alsoChanged: [],
  };
}

function addFailure(
  failures: Map<string, WriteFailedIssue>,
  { project, record, problems, notTried: left }: TaskOutcome,
): void {
  if (!problems.length && !left.length) return;
  const why = problems.map((problem) => problem.why);
  if (left.length) why.push(NOT_TRIED);
  const issue = failedWriteIssue({
    project,
    record,
    why: why.join(" "),
    written: problems.at(-1)?.written ?? "no",
    notTried: left,
  });
  const earlier = failures.get(issue.key);
  failures.set(issue.key, {
    ...issue,
    why: earlier ? `${earlier.why} ${issue.why}` : issue.why,
    notTried: [...(earlier?.notTried ?? []), ...left],
  });
}

function describeAll(tasks: Task[]): Carried {
  const carried = emptyCarried();
  for (const task of tasks) {
    carried.counts[task.countsAs]++;
    carried.changes.push(...task.steps.map((step) => describeStep(task, step)));
  }
  return carried;
}

function emptyCarried(): Carried {
  const counts: Counts = {
    unchanged: 0,
    updated: 0,
    linked: 0,
    recordsCreated: 0,
    projectsCreated: 0,
    finished: 0,
    failed: 0,
  };
  return { counts, changes: [], alsoChanged: [], failures: [] };
}

function listIssues(
  { records, decisions }: SyncParts,
  exists: ReturnType<typeof existsIn>,
  raised: SyncIssue[],
  isDryRun: boolean,
): SyncIssue[] {
  const { ignored, reviewedMerges } = decisions;
  const planned = isDryRun ? raised.filter(isMerge) : [];
  const plannedPairs = new Set(planned.map(pairOf));
  const waiting = records.merges
    .latest()
    .filter(({ id }) => !reviewedMerges.has(id))
    .map(({ issue }) => issue)
    .filter((issue) => !plannedPairs.has(pairOf(issue)))
    .filter(
      ({ project, record }) =>
        !ignored.projects.includes(project.id) &&
        exists.projectOutsideTrash(project.id) &&
        exists.record(record?.id),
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

function concerns(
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

function existsIn({ things, records }: Snapshot, table: Table) {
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

function findUnknown(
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

function splitDeferred(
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

function narrowReport(
  report: PlanReport,
  { onlyProject }: RunScope,
): PlanReport {
  if (onlyProject === null) return report;
  const { closedRecords, goneProjects, differentTexts, ignored } = report;
  return {
    closedRecords: closedRecords.filter(
      ({ project }) => project.id === onlyProject,
    ),
    goneProjects: goneProjects.filter(
      ({ projectId }) => projectId === onlyProject,
    ),
    heldBack: [],
    differentTexts: differentTexts.filter(
      ({ project }) => project.id === onlyProject,
    ),
    ignored: ignored.filter(({ project }) => project?.id === onlyProject),
  };
}

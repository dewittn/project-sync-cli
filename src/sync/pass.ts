import { describeError, Failure } from "../failure.ts";
import type { Table } from "../nocodb/table.ts";
import type {
  IgnoreList,
  PlanningInput,
  PlanningLimits,
  SyncedTexts,
} from "../planning/input.ts";
import { makePlan } from "../planning/make-plan.ts";
import { resolveMapping } from "../planning/mapping.ts";
import { readRounds } from "../planning/rounds.ts";
import type { Plan, RecordId } from "../planning/plan.ts";
import type { FieldMappings } from "../settings/config.ts";
import type { ThingsSource } from "../things/things.ts";
import { carryOut, type LogFailure, type TaskOutcome } from "./carry-out.ts";
import type { Decisions } from "./decisions.ts";
import type { EditDecisions } from "./decisions-edit.ts";
import { RecordWriter } from "./record-writer.ts";
import {
  type InterruptedCreation,
  recover,
  type Recovery,
  settleUnclear,
} from "./recovery.ts";
import {
  type Counts,
  failedWriteIssue,
  type Names,
  type SyncResult,
  type WriteFailedIssue,
} from "./result.ts";
import type { Clock, Run, RunRecords, RunScope } from "./run-records.ts";
import {
  describeStep,
  type Snapshot,
  type Step,
  type Task,
  type TaskTools,
  toTasks,
} from "./tasks.ts";

export type SyncParts = {
  things: ThingsSource;
  table: Table;
  records: RunRecords;
  decisions: Decisions;
  fieldMappings: FieldMappings;
  limits: PlanningLimits;
  newRoundStatus: string;
  clock?: Clock;
  stopIfAsked?: () => void;
  editDecisions?: EditDecisions;
  logFailure?: LogFailure;
  isSecret?: (text: string) => boolean;
};

export type PassScope = RunScope & { onlyRecord?: RecordId };

export type Prepared = {
  plan: Plan;
  recovery: Recovery;
  tasks: Task[];
  input: PlanningInput;
  ignored: IgnoreList;
  tools: TaskTools;
};

export type Carried = Pick<
  SyncResult,
  "counts" | "names" | "changes" | "leftOut" | "alsoChanged"
> & {
  failures: WriteFailedIssue[];
};

export type DoneBefore = Pick<Carried, "failures" | "alsoChanged">;

export class StoppedError extends Failure {
  override name = "StoppedError";
  override readonly cause: unknown;
  readonly before: DoneBefore;

  constructor(cause: unknown, before: DoneBefore) {
    super(describeError(cause).message);
    this.cause = cause;
    this.before = before;
  }
}

const BEFORE_CREATION_MS = 2_000;
const NOT_TRIED = "The other changes for it were not tried.";
const PIECE = "a part of the NocoDB token";

export async function readBothSides(parts: SyncParts): Promise<Snapshot> {
  const { things, table } = parts;
  const records = await reading("NocoDB", () => table.readAll());
  const projects = await reading("Things", () => things.readProjects());
  const all = [...projects.open, ...projects.closed, ...projects.setAside];
  const holder = all.find((project) => table.holdsToken(project));
  if (holder)
    throw new Failure(
      `The project ${holder.id} in Things holds the NocoDB token in its title, note or tags, so nothing was changed. Remove it there.`,
    );
  refuseSecrets(parts, records, all);
  return { records, things: projects };
}

function refuseSecrets(
  { table, fieldMappings, isSecret }: SyncParts,
  records: Snapshot["records"],
  projects: object[],
): void {
  if (!isSecret) return;
  const isHeldBy = (values: unknown[]) =>
    values.flat().some((value) => typeof value === "string" && isSecret(value));
  const fields = Object.values(resolveMapping(table.shape, fieldMappings));
  const record = records.find((row) =>
    isHeldBy(fields.map(({ title }) => row[title])),
  );
  if (record)
    throw new Failure(
      `The record ${table.idOf(record)} in NocoDB holds ${PIECE}, so nothing was changed. Remove it there.`,
    );
  if (projects.some((project) => isHeldBy(Object.values(project))))
    throw new Failure(
      `A project in Things holds ${PIECE} in its title, note, area or tags, so nothing was changed. Remove it there.`,
    );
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

export async function prepare(
  parts: SyncParts,
  snapshot: Snapshot,
  scope: PassScope,
): Promise<Prepared> {
  const { table, records, decisions, fieldMappings, limits } = parts;
  const { newRoundStatus } = parts;
  const { shape } = table;
  const fields = resolveMapping(shape, fieldMappings);
  const { primaryKey } = shape;
  const { isTrial } = records;
  const tools = { snapshot, fields, primaryKey, isTrial };
  const knownRounds = records.rounds.known();
  const { ignored } = readRounds({
    things: snapshot.things,
    ignored: decisions.ignored,
    knownRounds,
  });
  const recovery = recover(tools, {
    creations: await findInterrupted(parts),
    merges: records.merges.latest(),
    ignored,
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
    newRoundStatus,
    knownRounds,
  };
  settleUnclear(recovery, findLinks(makePlan(input), scope));
  const plan = makePlan({
    ...input,
    recordsInDoubt: [...recovery.blockedRecords],
  });
  recovery.rounds = plan.roundsToRemember ?? [];
  const recovered: TaskTools = { ...tools, snapshot: recovery.snapshot };
  const planned = toTasks(plan, recovered, { ...scope, ...recovery });
  const tasks = [...recovery.tasks, ...planned].filter(({ project, record }) =>
    isInScope(scope, project?.id, record?.id),
  );
  return { plan, recovery, tasks, input, ignored, tools: recovered };
}

function isInScope(
  { onlyProject, onlyRecord }: PassScope,
  projectId: string | undefined,
  recordId: RecordId | undefined,
): boolean {
  if (onlyProject !== null) return projectId === onlyProject;
  return onlyRecord === undefined || String(recordId) === String(onlyRecord);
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
      createdSince: since.filter(({ id, round }) => !round && !known.has(id)),
    });
  }
  return interrupted;
}

function findLinks({ projects }: Plan, scope: PassScope) {
  return projects.flatMap(({ project, record, decision }) =>
    decision === "link" && isInScope(scope, project.id, record!.id)
      ? [{ projectId: project.id, recordId: record!.id }]
      : [],
  );
}

export async function carryOutAll(
  parts: SyncParts,
  snapshot: Snapshot,
  { recovery, tasks }: Pick<Prepared, "recovery" | "tasks">,
  run: Run,
): Promise<Carried> {
  const { things, table, fieldMappings, logFailure } = parts;
  const { stopIfAsked = () => {} } = parts;
  await noteWhatWasFound(recovery, run);
  const fields = resolveMapping(table.shape, fieldMappings);
  const writer = new RecordWriter(table, fields, snapshot.records);
  const tools = { things, writer, run, fields, logFailure };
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
      carried.leftOut.push(...outcome.leftOut);
      carried.alsoChanged.push(...outcome.alsoChanged);
      if (!wasStopped && outcome.problems.length) carried.counts.failed++;
      else if (!wasStopped) count(carried, task);
      if (outcome.problems.length && task.countsAs === "finished")
        subjects.forEach((subject) => failed.add(subject));
      addFailure(failures, outcome);
    }
  } catch (error) {
    throw new StoppedError(error, {
      failures: [...failures.values()],
      alsoChanged: carried.alsoChanged,
    });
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
  await run.records.rounds.remember(recovery.rounds, run.stamp);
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
    leftOut: [],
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

export function describeAll(tasks: Task[]): Carried {
  const carried = emptyCarried();
  for (const task of tasks) {
    count(carried, task);
    const describe = (step: Step) => describeStep(task, step);
    carried.changes.push(...task.steps.map(describe));
    carried.leftOut.push(...task.leftOut.map(describe));
  }
  return carried;
}

function count(
  { counts, names }: Carried,
  { countsAs, project, record }: Task,
): void {
  counts[countsAs]++;
  if (countsAs in names)
    names[countsAs as keyof Names].push(project?.title ?? record?.title ?? "");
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
    leftOut: 0,
  };
  const names: Names = {
    linked: [],
    recordsCreated: [],
    projectsCreated: [],
    finished: [],
  };
  return {
    counts,
    names,
    changes: [],
    leftOut: [],
    alsoChanged: [],
    failures: [],
  };
}

import { sameProjectIn } from "../planning/choice.ts";
import { type MappedFields, resolveMapping } from "../planning/mapping.ts";
import {
  findCleared,
  hasBegun,
  hasLanded,
  joinChanges,
  sortChanges,
} from "./choice-outcome.ts";
import { findWork, type Work } from "./choice-work.ts";
import type {
  Choice,
  ChoiceEnd,
  StoredChoice,
  WrittenParts,
} from "./choices.ts";
import type { DecisionsEdit } from "./decisions-edit.ts";
import {
  editLines,
  finalLines,
  hasOwnerWritten,
  ignoreRecords,
} from "./owner-lines.ts";
import {
  type Carried,
  carryOutAll,
  type PassScope,
  prepare,
  type Prepared,
  reading,
  StoppedError,
  type SyncParts,
} from "./pass.ts";
import { examine, type Situation } from "./queue.ts";
import type { FinishedChoice, WriteFailedIssue } from "./result.ts";
import type { Run } from "./run-records.ts";

type Finished = {
  parts: SyncParts;
  end: ChoiceEnd;
  failures: WriteFailedIssue[];
};
type FinishedAll = {
  parts: SyncParts;
  finished: FinishedChoice[];
  failures: WriteFailedIssue[];
};
type Began = {
  parts: SyncParts;
  stored: StoredChoice;
  prepared: Prepared;
  run: Run;
  read: { primaryKey: string; fields: MappedFields };
  earlier: ReturnType<typeof sortChanges>;
};

export const OWNER_WROTE =
  "the owner has written about it in the decisions file since it was chosen, and that comes first";
const STILL_OPEN = "It is still open after that.";

export async function finishOpenChoices(
  parts: SyncParts,
  run: Run,
  onlyProject: string | null = null,
): Promise<FinishedAll> {
  const all: FinishedAll = { parts, finished: [], failures: [] };
  for (const stored of run.records.choices.open()) {
    if (onlyProject !== null && stored.choice.project?.id !== onlyProject)
      continue;
    const {
      parts: next,
      end,
      failures,
    } = await finishChoice(all.parts, stored, run, await examine(all.parts));
    all.parts = next;
    all.finished.push({ ...stored, end });
    all.failures.push(...failures);
  }
  return all;
}

export async function finishChoice(
  parts: SyncParts,
  stored: StoredChoice,
  run: Run,
  situation: Situation,
): Promise<Finished> {
  const { choice } = stored;
  const scope = scopeOf(choice);
  const { snapshot } = situation;
  const { shape } = parts.table;
  const fields = resolveMapping(shape, parts.fieldMappings);
  const prepared = await prepare(parts, snapshot, scope);
  const changes = run.records.journal.changesFor(stored);
  const read = { primaryKey: shape.primaryKey, fields };
  const earlier = sortChanges(changes, { ...read, ...snapshot });
  const began = { parts, stored, prepared, run, read, earlier };
  const work = findWork(
    parts,
    choice,
    { ...situation, prepared },
    {
      scope,
      hasBegun: hasBegun(
        choice,
        changes,
        fields,
        sameProjectIn(prepared.input),
      ),
    },
  );
  const isCarriedOut = "tasks" in work && work.isCarriedOut;
  if (!isCarriedOut && hasOwnerWritten(parts.decisions, choice))
    return drop(began, OWNER_WROTE);
  if ("obstacle" in work) return drop(began, work.obstacle);
  return carryOutChoice(began, situation, work);
}

async function drop(began: Began, why: string): Promise<Finished> {
  const { stored, earlier, read } = began;
  const sorted = joinChanges(earlier);
  const cleared = findCleared(stored.choice, sorted, read.fields);
  const end: ChoiceEnd = {
    outcome: "dropped",
    why,
    cleared,
    alsoChanged: [],
    ...sorted,
  };
  return close(began, end, ignoreRecords(stored.choice, cleared), []);
}

async function carryOutChoice(
  began: Began,
  { snapshot }: Situation,
  { tasks, settles = [] }: Extract<Work, { tasks: unknown }>,
): Promise<Finished> {
  const { parts, stored, prepared, run, read } = began;
  const { settled } = prepared.recovery;
  const recovery = {
    ...prepared.recovery,
    settled: [...settled, ...settles],
  };
  const known = run.records.journal.changesFor(stored).length;
  const work = { recovery, tasks };
  const carried = await carryOutAll(parts, snapshot, work, run);
  const { failures, alsoChanged, leftOut } = carried;
  try {
    const outcome = await findOutcome(began, carried, known);
    const cleared = findCleared(stored.choice, outcome, read.fields);
    const end: ChoiceEnd = {
      ...outcome,
      cleared,
      alsoChanged,
      ...(leftOut.length ? { leftOut } : {}),
    };
    const lines =
      end.outcome === "done"
        ? finalLines(stored.choice, cleared)
        : ignoreRecords(stored.choice, cleared);
    return await close(began, end, lines, failures);
  } catch (error) {
    throw new StoppedError(error, { failures, alsoChanged });
  }
}

async function findOutcome(
  { parts, stored, run, read, earlier, prepared }: Began,
  { failures }: Carried,
  known: number,
): Promise<Pick<ChoiceEnd, "outcome" | "why"> & WrittenParts> {
  const { table } = parts;
  const { choice } = stored;
  const changes = run.records.journal.changesFor(stored);
  const isUnsure =
    failures.length > 0 && changes.some(({ written }) => written !== "no");
  const now = isUnsure
    ? { ...read, records: await reading("NocoDB", () => table.readAll()) }
    : read;
  const sorted = joinChanges([
    ...earlier,
    ...sortChanges(changes.slice(known), now),
  ]);
  const why = failures.map((failure) => failure.why).join(" ") || null;
  if (failures.length) {
    const isDone =
      hasLanded(choice, now) &&
      hasBegun(choice, changes, read.fields, sameProjectIn(prepared.input));
    return { outcome: isDone ? "done" : "failed", why, ...sorted };
  }
  return (await isStillOpen(parts, choice))
    ? { outcome: "failed", why: STILL_OPEN, ...sorted }
    : { outcome: "done", why, ...sorted };
}

async function isStillOpen(
  parts: SyncParts,
  { resolution, issue }: Choice,
): Promise<boolean> {
  if (resolution !== "retry") return false;
  const { issues } = await examine(parts);
  return issues.some(({ key }) => key === issue.key);
}

async function close(
  { parts, stored, run }: Began,
  end: ChoiceEnd,
  lines: DecisionsEdit,
  failures: WriteFailedIssue[],
): Promise<Finished> {
  const changed = await editLines(parts, lines);
  await run.records.choices.end(stored.id, end, run.stamp);
  return { parts: changed, end, failures };
}

function scopeOf({ issue, project, record, syncsStatus }: Choice): PassScope {
  const isAboutRecord = issue.kind === "write_failed" && !project;
  return {
    onlyProject: project?.id ?? null,
    syncsStatus,
    ...(isAboutRecord ? { onlyRecord: record!.id } : {}),
  };
}

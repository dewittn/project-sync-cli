import type { Written } from "../nocodb/request-error.ts";
import type { MappedFields } from "../planning/mapping.ts";
import { compareText } from "../planning/order.ts";
import type { RecordId, Texts } from "../planning/plan.ts";
import type { WriteResult } from "../things/project-writer.ts";
import type { ThingsSource } from "../things/things.ts";
import type { JournaledWrite } from "./journal.ts";
import { RecordsError } from "./json-lines.ts";
import type {
  FailedWrite,
  RecordWriter,
  WriteOutcome,
} from "./record-writer.ts";
import type { AlsoChanged, Change } from "./result.ts";
import type { Run } from "./run-records.ts";
import { describeStep, type Step, type Task } from "./tasks.ts";

export type CarryOutTools = {
  things: ThingsSource;
  writer: RecordWriter;
  run: Run;
  fields: MappedFields;
  logFailure?: LogFailure;
};

export type LogFailure = (failure: FailedWrite) => Promise<void>;

export type TaskOutcome = Pick<Task, "project" | "record"> & {
  changes: Change[];
  problems: { why: string; written: Written }[];
  notTried: Change[];
  alsoChanged: AlsoChanged[];
  leftOut: Change[];
};

type Progress = { task: Task; createdProject?: string; creationId?: string };
type StepOutcome = WriteOutcome & { alsoChanged?: string[] };

export async function carryOut(
  original: Task,
  tools: CarryOutTools,
): Promise<TaskOutcome> {
  const { run } = tools;
  const { journal, merges } = run.records;
  const outcome: TaskOutcome = {
    project: original.project,
    record: original.record,
    changes: [],
    problems: [],
    notTried: [],
    alsoChanged: [],
    leftOut: [],
  };
  const texts = original.texts && { ...original.texts };
  const unknownTexts = new Set(original.steps.flatMap(sideWritten));
  const progress: Progress = { task: original };
  const mergeId = original.merge
    ? await merges.start(original.merge, run.stamp)
    : original.finishesMerge;
  let isAnythingWritten = false;

  for (const [index, step] of original.steps.entries()) {
    const write = journal.prepare(describeStep(progress.task, step), run.stamp);
    const performed = await perform(step, progress, write, tools).catch(
      (error: unknown) => afterMistake(error, write),
    );
    const { written, problem, id, alsoChanged, held } = performed;
    await write.end(written, problem);
    if (problem !== null)
      await tools.logFailure?.(
        describeFailure(problem, performed, write, journal.file),
      );
    if (written !== "no") isAnythingWritten = true;
    if (write.sent && written !== "no")
      outcome.changes.push(asConfirmed(write.sent, written));
    noteNewItem(step, progress, id, write);
    for (const side of sideWritten(step))
      if (texts && held !== undefined) {
        texts[side] = held;
        unknownTexts.delete(side);
      }
    if (alsoChanged?.length)
      outcome.alsoChanged.push({
        projectId: progress.task.project?.id ?? "",
        items: alsoChanged,
      });
    if (problem === null) continue;
    outcome.problems.push({ why: problem, written });
    if (!canGoOn(step, written, progress)) {
      outcome.notTried = original.steps
        .slice(index + 1)
        .map((later) => describeStep(progress.task, later));
      break;
    }
  }

  if (!outcome.notTried.length)
    for (const step of original.leftOut) {
      const change = describeStep(progress.task, step);
      await journal.leaveOut(change, run.stamp);
      outcome.leftOut.push(change);
    }

  const areTextsKnown = unknownTexts.size === 0;
  if (mergeId && areTextsKnown)
    await merges.end(mergeId, "finished", run.stamp);
  if (original.merge && mergeId && !isAnythingWritten)
    await merges.end(mergeId, "dropped", run.stamp);
  const { project, record } = progress.task;
  Object.assign(outcome, { project, record });
  if (areTextsKnown && texts && project && record)
    await run.remember({
      projectId: project.id,
      recordId: record.id,
      ...agreedTexts(original, texts),
    });
  if (outcome.problems.every(({ written }) => written === "yes")) {
    if (project && original.namesCreation)
      await journal.addCreated(original.namesCreation, project.id, run.stamp);
    for (const id of [original.settlesCreation, progress.creationId])
      if (id) await journal.settle(id, run.stamp);
  }
  return outcome;
}

function asConfirmed(change: Change, written: Written): Change {
  return change.round && written === "maybe"
    ? { ...change, isUnconfirmed: true }
    : change;
}

function agreedTexts({ leftOut }: Task, texts: Texts): Texts {
  const left = leftOut.find((step) => step.kind === "write note");
  return left ? { note: left.from, goal: left.from } : texts;
}

function describeFailure(
  problem: string,
  { written, failure }: StepOutcome,
  { sent }: JournaledWrite,
  file: string,
): FailedWrite {
  const { message, details } = failure ?? {};
  const known = { ...details, written, ...(sent ? { change: sent.id } : {}) };
  if (message === undefined) return { message: problem, details: known };
  const where = sent ? ` The reason is in ${file}.` : "";
  return { message: message + where, details: known };
}

function sideWritten(step: Step): (keyof Texts)[] {
  if (step.kind === "write note" || step.kind === "create project")
    return ["note"];
  if (step.kind !== "update record" && step.kind !== "create record") return [];
  return step.changes.some(({ property }) => property === "notes")
    ? ["goal"]
    : [];
}

function canGoOn(
  step: Step,
  written: Written,
  { createdProject }: Progress,
): boolean {
  if (step.kind === "write note" || step.kind === "set status tag") return true;
  if (step.kind === "create project") return createdProject !== undefined;
  return written === "yes";
}

function noteNewItem(
  step: Step,
  progress: Progress,
  id: RecordId | undefined,
  { sent }: JournaledWrite,
): void {
  if (id === undefined) return;
  const { task } = progress;
  if (step.kind === "create record")
    progress.task = {
      ...task,
      record: { id, title: task.project!.title, status: null },
    };
  if (step.kind !== "create project") return;
  progress.createdProject = String(id);
  progress.creationId = sent?.id;
  progress.task = {
    ...task,
    project: { id: String(id), title: step.project.title },
  };
}

async function perform(
  step: Step,
  { task, createdProject }: Progress,
  write: JournaledWrite,
  { things, writer, fields }: CarryOutTools,
): Promise<StepOutcome> {
  const { project, record, expected } = task;
  switch (step.kind) {
    case "update record":
      return writer.update(record!.id, expected, step.changes, write);
    case "create record":
      return writer.create(project!.id, step.changes, write);
    case "link new project": {
      const { field, from, why } = step;
      const change = {
        field,
        property: "id" as const,
        from: from as string | null,
        to: createdProject!,
        why,
      };
      return writer.update(record!.id, expected, [change], write);
    }
    case "write note": {
      const outcome = toOutcome(
        await things.writeNote(
          { ...project!, notes: step.from },
          step.to,
          (notes, next) => write.start({ notes }, { notes: next }),
        ),
      );
      const isStillOld = outcome.held === step.from;
      return isStillOld ? { ...outcome, held: undefined } : outcome;
    }
    case "set status tag":
      return toOutcome(
        await things.setStatusTag(
          { ...project!, tags: step.from },
          step.status,
          fields.status.options ?? [],
          (tags, next) =>
            write.start({ tags: sorted(tags) }, { tags: sorted(next) }),
        ),
      );
    case "create project": {
      const obstacle = await writer.checkBeforeCreation(record!.id, expected);
      if (obstacle) return obstacle;
      return toOutcome(
        await things.createProject(step.project, {
          beforeWrite: () => write.start({}, { ...step.project }),
          onCreated: (id) => write.created(id),
        }),
      );
    }
  }
}

function afterMistake(error: unknown, { sent }: JournaledWrite): StepOutcome {
  if (error instanceof RecordsError) throw error;
  const said = error instanceof Error ? error.message : "no reason given";
  return {
    written: sent ? "maybe" : "no",
    problem: `This is a mistake in prjsync: ${said}`,
  };
}

function sorted(tags: string[]): string[] {
  return tags.toSorted(compareText);
}

function toOutcome(result: WriteResult): StepOutcome {
  if (result.ok) {
    const { id, alsoChanged, notes: held } = result;
    return { written: "yes", problem: null, id, alsoChanged, held };
  }
  const { written, message, id, withoutReason, details } = result.failure;
  const failure = { message: withoutReason, details };
  return { written, problem: message, id, held: result.notes, failure };
}

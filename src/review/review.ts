import { type Background, readBackground } from "../agent/background.ts";
import { isMissingText } from "../agent/required-text.ts";
import { syncsStatus } from "../agent/answer.ts";
import { holdsSecret } from "../agent/check-choice.ts";
import { toPlainLines } from "../agent/one-line.ts";
import type { Candidate, ProjectState, RecordRef } from "../planning/plan.ts";
import { cleanText, isSameText } from "../planning/texts.ts";
import type { Choice } from "../sync/choices.ts";
import { planWork } from "../sync/choice-work.ts";
import type { Decisions } from "../sync/decisions.ts";
import { toNote } from "../sync/decisions-edit.ts";
import { finishOpenChoices } from "../sync/finish-choice.ts";
import { drawIssue } from "../sync/owner-pick.ts";
import type { SyncParts } from "../sync/pass.ts";
import { type Queue, type QueuedIssue, readQueue } from "../sync/queue.ts";
import type { Change, FinishedChoice } from "../sync/result.ts";
import type { Run, RunRecords } from "../sync/run-records.ts";
import {
  describeChoice,
  type OwnerChoice,
  type Settled,
  settleIssue,
} from "../sync/settle.ts";
import {
  describeStep,
  findProject,
  findRecord,
  isMerge,
  readExpected,
} from "../sync/tasks.ts";
import { isSameId, textOf } from "../sync/values.ts";
import { type Answer, listSteps, type Step, toRequest } from "./answers.ts";
import { type Search, searchRecords } from "./search.ts";

export type InLock = <T>(
  work: (parts: SyncParts, run: Run) => Promise<T>,
) => Promise<T>;

export type Item = {
  queued: QueuedIssue;
  position: number;
  total: number;
  question: { text: string; isFromAgent: boolean } | null;
  waitsFor: RecordRef | null;
  steps: Step[];
  failed: Change[];
  retried: Change[];
  background: Background;
  notMerged: { side: "note" | "goal"; text: string }[];
  isTrial: boolean;
};

export type HeldBy = {
  title: string | null;
  state: ProjectState | "missing";
  isOnlyPlanned: boolean;
};

export type Effects = {
  changes: Change[];
  leftOut: Change[];
  clears: RecordRef[];
  passedOver: RecordRef[];
  alreadyIgnored: RecordRef[];
  stopsIgnoring: boolean;
  overwrites: boolean;
};

export type LinkCheck =
  | { kind: "held"; by: HeldBy | null }
  | { kind: "not possible"; why: string }
  | ({ kind: "possible" } & Effects);

export type Changed = { sure: Change[]; unsure: Change[] };

export type Outcome = { finishedBefore: FinishedChoice[] } & (
  | {
      kind: "settled";
      choice: FinishedChoice;
      changed: Changed;
      isStillOpen: boolean;
    }
  | { kind: "changed" | "gone" | "not corrected" }
);

type Held = { queue: Queue; records: RunRecords; decisions: Decisions };

const NOT_CORRECTED = "It is not corrected yet.";
const NAMED_IN_THE_REPLY: Choice["resolution"][] = ["set-status", "text"];

export class Review {
  readonly #inLock: InLock;
  readonly #isSecret: (text: string) => boolean;
  readonly #isTrial: boolean;
  readonly #passed = new Set<string>();
  #held: Held | undefined;
  #first = new Set<string>();
  #answered = 0;

  constructor(
    inLock: InLock,
    isSecret: (text: string) => boolean,
    isTrial = false,
  ) {
    this.#isTrial = isTrial;
    this.#inLock = inLock;
    this.#isSecret = isSecret;
  }

  get answered(): number {
    return this.#answered;
  }

  get open(): number {
    const { queue } = this.#read();
    return queue.open.length + queue.deferred.length;
  }

  load(): Promise<FinishedChoice[]> {
    return this.#inLock(async (parts, run) => {
      const {
        parts: current,
        finished,
        failures,
      } = await finishOpenChoices(this.#guard(parts), run);
      const queue = await readQueue(current, "person", run.stamp, failures);
      await run.finishChoice(queue.listing, queue.prepared.plan.report);
      this.#hold(queue, current.decisions, parts.records);
      return finished;
    });
  }

  next(): Item | undefined {
    const { queue, records } = this.#read();
    const left = this.#ordered().filter(
      (one) => !this.#passed.has(this.#nameOf(one)),
    );
    const isUnclearLeft = left.some(({ issue }) => isUnclear(issue));
    const queued = left.find(
      (one) => !isUnclearLeft || !this.#blockerOf(one.issue),
    );
    if (!queued) return undefined;
    const { prepared } = queue;
    const waitsFor = this.#blockerOf(queued.issue);
    const steps = listSteps(queued.issue, prepared, waitsFor !== null);
    const isFailure = queued.issue.kind === "write_failed";
    const canRetry = isFailure && steps.some(({ kind }) => kind === "retry");
    return {
      queued,
      position: this.#passed.size + 1,
      total: this.#passed.size + left.length,
      question: readQuestion(queued, records),
      waitsFor,
      steps,
      failed: isFailure ? records.journal.failedChanges(queued.issue) : [],
      retried: canRetry
        ? planned(this.#read(), queued, toRequest(queued, { kind: "retry" }))
            .changes
        : [],
      background: readBackground(prepared.input),
      notMerged: findNotMerged(queue, queued),
      isTrial: this.#isTrial,
    };
  }

  skip({ queued }: Item): void {
    this.#passed.add(this.#nameOf(queued));
  }

  search({ queued }: Item, words: string): Search {
    return searchRecords(this.#read().queue, queued, words);
  }

  isIgnored({ id }: RecordRef): boolean {
    const { ignored } = this.#read().decisions;
    return ignored.records.some((one) => isSameId(one, id));
  }

  holderOf(candidate: Candidate): HeldBy | null {
    return describeHolder(this.#read().queue, candidate);
  }

  problemWith(text: string): "secret" | "no words" | null {
    if (holdsSecret(text, this.#isSecret)) return "secret";
    return isMissingText(text) ? "no words" : null;
  }

  async check(
    { queued }: Item,
    answer: Answer & { kind: "link" | "link project" },
  ): Promise<LinkCheck> {
    const held = this.#read();
    const { queue } = held;
    if (answer.kind === "link" && !answer.candidate.canLink)
      return {
        kind: "held",
        by: describeHolder(queue, answer.candidate),
      };
    const request = toRequest(queued, answer);
    const drawn = await drawIssue(queue, queued, request.pick);
    const plan = planned(held, drawn, request);
    const { choice, changes, leftOut, obstacle } = plan;
    if (obstacle !== null) return { kind: "not possible", why: obstacle };
    const { clears, passedOver, stopsIgnoring = false } = choice;
    return {
      kind: "possible",
      changes,
      leftOut,
      clears: clears.map(({ record }) => record),
      passedOver,
      alreadyIgnored: [
        ...clears.map(({ record }) => record),
        ...passedOver,
      ].filter((record) => this.isIgnored(record)),
      stopsIgnoring,
      overwrites: [...changes, ...leftOut].some(isOverwriting),
    };
  }

  changedBy(finished: FinishedChoice, listed: Change[] = []): Changed {
    const { journal } = this.#read().records;
    const { resolution } = finished.choice;
    if (NAMED_IN_THE_REPLY.includes(resolution))
      return { sure: [], unsure: [] };
    const changes = journal
      .changesFor(finished)
      .filter(({ change }) => change.action !== resolution);
    const [sure, unsure] = (["yes", "maybe"] as const).map((wanted) =>
      changes
        .filter(({ written }) => written === wanted)
        .flatMap(({ change }) => withoutListed(change, listed)),
    ) as [Change[], Change[]];
    return { sure, unsure };
  }

  async answer(item: Item, answer: Answer): Promise<Outcome> {
    const { queued } = item;
    const listed = answer.kind === "retry" ? item.retried : answer.listed;
    const { asked, pick, ignoresRecord } = toRequest(queued, givenBy(answer));
    const { facts: seen } = await drawIssue(this.#read().queue, queued, pick);
    const isCorrection =
      asked.resolution === "retry" && queued.issue.kind === "invalid_value";
    const corrected = isCorrection ? queued : null;
    const owner: OwnerChoice = { seen, pick, ignoresRecord, corrected };
    return this.#inLock(async (parts, run) => {
      const { records } = parts;
      const settled = await settleIssue(this.#guard(parts), run, {
        issueId: queued.id,
        by: "person",
        syncsStatus: syncsStatus(records),
        owner,
        check: (found) =>
          isCorrection && found !== corrected
            ? { refusal: NOT_CORRECTED }
            : { asked },
        isRepeated: () => false,
      });
      const { listing, prepared } = settled.queue;
      await run.finishChoice(listing, prepared.plan.report);
      this.#hold(settled.queue, settled.decisions, records);
      return this.#conclude(item, settled, listed);
    });
  }

  #conclude(item: Item, settled: Settled, listed?: Change[]): Outcome {
    const { finished: finishedBefore, chosen, refusal } = settled;
    if (chosen) {
      this.#noteOutcome(item, settled, chosen);
      const isStillOpen = this.#ordered().some(
        ({ id }) => id === item.queued.id,
      );
      const changed = this.changedBy(chosen, listed);
      return {
        kind: "settled",
        choice: chosen,
        changed,
        isStillOpen,
        finishedBefore,
      };
    }
    if (refusal?.kind === "changed") return { kind: "changed", finishedBefore };
    if (refusal?.kind === "not allowed")
      return { kind: "not corrected", finishedBefore };
    this.skip(item);
    return { kind: "gone", finishedBefore };
  }

  #noteOutcome(
    item: Item,
    { added }: Settled,
    { choice, end }: FinishedChoice,
  ): void {
    if (end.outcome === "dropped") return;
    this.skip(item);
    if (end.outcome === "done") {
      this.#answered++;
      const merged = added.filter(
        ({ issue }) =>
          isMerge(issue) && issue.project.id === choice.project?.id,
      );
      this.#first = new Set(merged.map(({ id }) => id));
      return;
    }
    for (const one of added)
      if (one.issue.project?.id === choice.project?.id)
        this.#passed.add(this.#nameOf(one));
  }

  #ordered(): QueuedIssue[] {
    const { open, deferred } = this.#read().queue;
    const others = open.filter(({ id }) => !this.#first.has(id));
    return [
      ...open.filter(({ id }) => this.#first.has(id)),
      ...deferred,
      ...others.filter(({ issue }) => !isMerge(issue)),
      ...others.filter(({ issue }) => isMerge(issue)),
    ];
  }

  #nameOf({ id, issue }: QueuedIssue): string {
    return this.#blockerOf(issue) ? `${id} while it waits` : id;
  }

  #blockerOf(issue: QueuedIssue["issue"]): RecordRef | null {
    if (issue.kind === "unclear_creation" || issue.kind === "write_failed")
      return null;
    const { issues } = this.#read().queue.prepared.recovery;
    const blocker = issues.find(
      (one) =>
        one.kind === "unclear_creation" &&
        (one.projects.some(({ id }) => id === issue.project.id) ||
          issue.candidates.some(({ record }) =>
            isSameId(record.id, one.record.id),
          )),
    );
    return blocker?.record ?? null;
  }

  #guard(parts: SyncParts): SyncParts {
    return { ...parts, isSecret: this.#isSecret };
  }

  #hold(queue: Queue, decisions: Decisions, records: RunRecords): void {
    this.#held = { queue, decisions, records };
  }

  #read(): Held {
    if (!this.#held) throw new Error("The review was not loaded.");
    return this.#held;
  }
}

function isUnclear({ kind }: QueuedIssue["issue"]): boolean {
  return kind === "unclear_creation";
}

function findNotMerged(
  { prepared, snapshot }: Queue,
  { issue }: QueuedIssue,
): Item["notMerged"] {
  if (!isMerge(issue)) return [];
  const { tools } = prepared;
  const { notes } = tools.fields;
  const project = findProject(snapshot, issue.project.id);
  const row = findRecord({ ...tools, snapshot }, issue.record?.id);
  if (!project || !row || !notes) return [];
  const goal = textOf(row[notes.title]);
  return [
    { side: "note" as const, text: project.notes },
    { side: "goal" as const, text: goal },
  ].filter(({ text }) => !isSameText(text, issue.merged));
}

function givenBy(answer: Answer): Answer {
  if (answer.kind !== "text") return answer;
  const text = cleanText(toPlainLines(answer.text)).toWellFormed();
  return { ...answer, text };
}

function readQuestion(
  { id, question }: QueuedIssue,
  { choices }: RunRecords,
): Item["question"] {
  if (question === null) return null;
  const last = choices
    .all()
    .findLast(
      ({ choice }) => choice.issueId === id && choice.resolution === "defer",
    );
  const isFromAgent =
    last?.choice.by === "agent" &&
    toNote(last.choice.question ?? "") === question;
  return { text: question, isFromAgent };
}

function planned(
  { queue, records, decisions }: Held,
  queued: QueuedIssue,
  { asked, pick, ignoresRecord }: ReturnType<typeof toRequest>,
): Pick<Effects, "changes" | "leftOut"> & {
  choice: Choice;
  obstacle: string | null;
} {
  const choice = describeChoice(
    queue,
    queued,
    asked,
    {
      by: "person",
      syncsStatus: syncsStatus(records),
      owner: { seen: queued.facts, pick, ignoresRecord, corrected: null },
    },
    decisions,
  );
  const scope = {
    onlyProject: choice.project?.id ?? null,
    syncsStatus: choice.syncsStatus,
  };
  const work = planWork({ records, decisions }, choice, queue, scope);
  if ("obstacle" in work)
    return { choice, changes: [], leftOut: [], obstacle: work.obstacle };
  const describe = (which: "steps" | "leftOut") =>
    work.tasks.flatMap((task) =>
      task[which].map((step) => describeStep(task, step)),
    );
  return {
    choice,
    changes: describe("steps"),
    leftOut: describe("leftOut"),
    obstacle: null,
  };
}

function withoutListed(change: Change, listed: Change[]): Change[] {
  const isListed = ([field, value]: [string, unknown]) =>
    listed.some(
      ({ side, recordId, new: next }) =>
        side === change.side &&
        (side === "things" || isSameId(recordId, change.recordId)) &&
        field in next &&
        isSameValue(next[field], value),
    );
  const left = Object.entries(change.new).filter((one) => !isListed(one));
  return left.length ? [{ ...change, new: Object.fromEntries(left) }] : [];
}

function isSameValue(one: unknown, other: unknown): boolean {
  const toText = (value: unknown) =>
    JSON.stringify(Array.isArray(value) ? value.toSorted() : value);
  return toText(one) === toText(other);
}

function isOverwriting({ old }: Change): boolean {
  return Object.entries(old).some(
    ([field, value]) =>
      field !== "tags" && typeof value === "string" && value.trim() !== "",
  );
}

function describeHolder(
  { prepared }: Queue,
  { holder, record }: Candidate,
): HeldBy | null {
  if (!holder) return null;
  const { tools } = prepared;
  const { projectId, state } = holder;
  const title = findProject(tools.snapshot, projectId)?.title ?? null;
  const carried = readExpected(tools, record.id)[tools.fields.id.title];
  return { title, state, isOnlyPlanned: !textOf(carried).trim() };
}

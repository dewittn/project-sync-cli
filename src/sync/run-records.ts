import type { SyncedTexts } from "../planning/input.ts";
import type { PlanReport } from "../planning/plan.ts";
import { Choices, type EndedChoice } from "./choices.ts";
import { type IdEntry, IssueIds } from "./issue-ids.ts";
import {
  type ChangeCount,
  Journal,
  type JournalEntry,
  type TakeStamp,
} from "./journal.ts";
import { inTrial, type RecordFile } from "../home/files.ts";
import { JsonLines, type RecordsHome } from "./json-lines.ts";
import { type MergeEntry, Merges } from "./merges.ts";
import { RoundMemory, type RoundNews } from "./round-memory.ts";
import type { DoneBefore } from "./pass.ts";
import type {
  AlsoChanged,
  Change,
  Counts,
  DeferredIssue,
  SyncIssue,
  SyncResult,
  WriteFailedIssue,
} from "./result.ts";

const SESSION_BREAK_MS = 12 * 60 * 60 * 1_000;

export type Clock = () => Date;
type Stamp = ReturnType<TakeStamp>;

type RunEntry = Stamp &
  (
    | ({ event: "started"; table: string; isChoice?: true } & RunScope)
    | { event: "stopped"; reason: string; alsoChanged?: AlsoChanged[] }
    | ({ event: "finished" } & Counts & {
          openIssues: number;
          deferredIssues: number;
          alsoChanged: AlsoChanged[];
          report: PlanReport;
          unknownDecisions?: string[];
        })
    | {
        event: "listed";
        openIssues: number;
        deferredIssues: number;
        report: PlanReport;
      }
  );
type StartedEntry = Extract<RunEntry, { event: "started" }>;
type IssueEntry = Stamp & { question: string | null; issue: SyncIssue };
type TextEntry = Stamp & SyncedTexts & { table: string };

export type RecordsOf = { table: string; isTrial: boolean };

export type RunScope = { onlyProject: string | null; syncsStatus: boolean };

export type Listing = { issues: SyncIssue[]; deferred: DeferredIssue[] };

export type LastRun = RunScope & {
  runId: string;
  startedAt: string;
  finishedAt: string | null;
  stoppedBecause: string | null;
  counts: Counts | null;
  report: PlanReport | null;
  unknownDecisions: string[];
  failures: WriteFailedIssue[];
  rounds: RoundNews[];
} & Listing;

export type CreatedItem = Pick<
  Extract<JournalEntry, { event: "created" }>,
  "side" | "id" | "title"
>;

export type Session = {
  last: LastRun;
  earlier: LastRun[];
  choices: EndedChoice[];
  created: CreatedItem[];
  leftOut: Change[];
  rounds: RoundNews[];
  alsoChanged: AlsoChanged[];
  stoppedChoices: string[];
  notWritten: SyncIssue[];
  settledFailures: SyncIssue[];
};

type Files = {
  runs: JsonLines<RunEntry>;
  issues: JsonLines<IssueEntry>;
  journal: JsonLines<JournalEntry>;
  merges: JsonLines<MergeEntry>;
  texts: JsonLines<TextEntry>;
  ids: JsonLines<IdEntry>;
};

export class RunRecords {
  readonly journal: Journal;
  readonly merges: Merges;
  readonly choices: Choices;
  readonly rounds: RoundMemory;
  readonly ids: IssueIds;
  readonly isTrial: boolean;
  readonly #files: Files;
  readonly #table: string;
  readonly #clock: Clock;

  private constructor(
    files: Files,
    { table, isTrial }: RecordsOf,
    clock: Clock,
  ) {
    this.isTrial = isTrial;
    this.#files = files;
    this.#table = table;
    this.#clock = clock;
    this.journal = new Journal(files.journal, table);
    this.merges = new Merges(files.merges, table);
    this.choices = new Choices(files.journal, table);
    this.rounds = new RoundMemory(files.journal, table);
    this.ids = new IssueIds(files.ids, table, isTrial ? "t" : "i");
  }

  static async open(
    home: RecordsHome,
    of: RecordsOf,
    clock: Clock = () => new Date(),
  ): Promise<RunRecords> {
    const open = <T extends object>(name: RecordFile) =>
      JsonLines.open<T>(home, of.isTrial ? inTrial(name) : name);
    const files: Files = {
      runs: await open("runs.jsonl"),
      issues: await open("issues.jsonl"),
      journal: await open("journal.jsonl"),
      merges: await open("merges.jsonl"),
      texts: await open("synced-texts.jsonl"),
      ids: await open("issue-ids.jsonl"),
    };
    return new RunRecords(files, of, clock);
  }

  syncedTexts(): SyncedTexts[] {
    const latest = new Map(
      this.#files.texts.entries
        .filter(
          (entry) =>
            entry.table === this.#table && !this.rounds.hasMovedSince(entry),
        )
        .map((entry) => [pairKey(entry), entry]),
    );
    return [...latest.values()].map(({ projectId, recordId, note, goal }) => ({
      projectId,
      recordId,
      note,
      goal,
    }));
  }

  lastRun(): LastRun | undefined {
    const started = this.#syncs().at(-1);
    return started && this.#describe(started);
  }

  latestSession(): Session | undefined {
    const syncs = this.#syncs();
    const last = syncs.at(-1);
    if (!last) return undefined;
    const start = syncs.findLastIndex(
      ({ time }, index) =>
        index === 0 || !isWithinSession(syncs[index - 1]!.time, time),
    );
    const described = syncs.slice(start).map((one) => this.#describe(one));
    const runs = this.#runsFrom(syncs[start]!.runId);
    const ends = this.#files.runs.entries.filter(({ runId }) =>
      runs.has(runId),
    );
    const syncIds = new Set(described.map(({ runId }) => runId));
    return {
      last: described.at(-1)!,
      earlier: described.slice(0, -1),
      choices: this.choices
        .all()
        .filter(
          ({ runId, end }) => runs.has(runId) || (end && runs.has(end.runId)),
        ),
      created: this.#files.journal.entries.flatMap((entry) =>
        entry.event === "created" && runs.has(entry.runId)
          ? [{ side: entry.side, id: entry.id, title: entry.title }]
          : [],
      ),
      leftOut: this.journal.leftOutIn(runs),
      rounds: this.rounds.newsIn(runs),
      alsoChanged: ends.flatMap((entry) =>
        "alsoChanged" in entry ? (entry.alsoChanged ?? []) : [],
      ),
      stoppedChoices: ends.flatMap((entry) =>
        entry.event === "stopped" && !syncIds.has(entry.runId)
          ? [entry.reason]
          : [],
      ),
      ...this.#failuresIn(described, runs),
    };
  }

  lastFailure(key: string): SyncIssue | undefined {
    return this.#files.issues.entries.findLast(({ issue }) => issue.key === key)
      ?.issue;
  }

  #syncs(): StartedEntry[] {
    return this.#started().filter(({ isChoice }) => !isChoice);
  }

  #started(): StartedEntry[] {
    return this.#files.runs.entries.filter(
      (entry): entry is StartedEntry =>
        entry.event === "started" && entry.table === this.#table,
    );
  }

  #describe({ runId, time, onlyProject, syncsStatus }: StartedEntry): LastRun {
    const end = this.#files.runs.entries.findLast(
      (entry) => entry.runId === runId && entry.event !== "started",
    );
    const finished = end?.event === "finished" ? end : undefined;
    return {
      runId,
      startedAt: time,
      onlyProject,
      syncsStatus,
      finishedAt: finished?.time ?? null,
      stoppedBecause: end?.event === "stopped" ? end.reason : null,
      counts: finished ? toCounts(finished) : null,
      report: this.#reportAfter(runId),
      unknownDecisions: finished?.unknownDecisions ?? [],
      failures: this.#files.issues.entries
        .filter((entry) => entry.runId === runId)
        .map(({ issue }) => issue)
        .filter((issue) => issue.kind === "write_failed"),
      rounds: this.rounds.newsIn(new Set([runId])),
      ...this.#listOpen(),
    };
  }

  #runsFrom(runId: string): Set<string> {
    const started = this.#started();
    const first = started.findIndex((entry) => entry.runId === runId);
    return new Set(started.slice(first).map((entry) => entry.runId));
  }

  #reportAfter(runId: string): PlanReport | null {
    const runs = this.#runsFrom(runId);
    const latest = this.#files.runs.entries.findLast(
      (entry) =>
        runs.has(entry.runId) &&
        (entry.event === "listed" || entry.event === "finished"),
    );
    return latest && "report" in latest ? latest.report : null;
  }

  #listOpen(): Listing {
    const open = this.ids.openKeys();
    const runs = new Set(this.#started().map(({ runId }) => runId));
    const stopped = new Set(
      this.#files.runs.entries
        .filter(({ event }) => event === "stopped")
        .map(({ runId }) => runId),
    );
    const latest = new Map<string, Pick<IssueEntry, "issue" | "question">>();
    for (const { runId, issue, question } of this.#files.issues.entries) {
      if (!runs.has(runId) || !open.has(issue.key)) continue;
      const known = latest.get(issue.key);
      latest.delete(issue.key);
      latest.set(issue.key, {
        issue,
        question: stopped.has(runId) ? (known?.question ?? null) : question,
      });
    }
    const listed = [...latest.values()];
    return {
      issues: listed
        .filter(({ question }) => question === null)
        .map(({ issue }) => issue),
      deferred: listed.flatMap(({ issue, question }) =>
        question === null ? [] : [{ issue, question }],
      ),
    };
  }

  #failuresIn(
    syncs: LastRun[],
    runs: Set<string>,
  ): Pick<Session, "notWritten" | "settledFailures"> {
    const open = this.ids.openKeys();
    const order = [...runs];
    const whole = new Set(
      this.#started()
        .filter(({ onlyProject }) => onlyProject === null)
        .map(({ runId }) => runId),
    );
    const lastListing = this.#files.runs.entries
      .filter(({ runId, event }) =>
        event === "finished" ? whole.has(runId) : event === "listed",
      )
      .reduce(
        (latest, { runId }) => Math.max(latest, order.indexOf(runId)),
        -1,
      );
    const failures = new Map(
      syncs.flatMap(({ runId, failures: failed }) =>
        failed.map((issue) => [issue.key, { issue, runId }] as const),
      ),
    );
    const closed = [...failures.values()].filter(
      ({ issue }) => !open.has(issue.key),
    );
    const isSettled = ({ runId }: { runId: string }) =>
      order.indexOf(runId) <= lastListing;
    return {
      notWritten: closed
        .filter((one) => !isSettled(one))
        .map(({ issue }) => issue),
      settledFailures: closed.filter(isSettled).map(({ issue }) => issue),
    };
  }

  startChoice(scope: RunScope): Promise<Run> {
    return this.startRun(scope, true);
  }

  async startRun(scope: RunScope, isChoice = false): Promise<Run> {
    const runId = newRunId(this.#clock());
    const run = new Run(runId, this, this.#files, this.#table, this.#clock);
    await this.#files.runs.append({
      event: "started",
      ...run.stamp(),
      table: this.#table,
      ...(isChoice ? { isChoice } : {}),
      ...scope,
    });
    return run;
  }
}

export class Run {
  readonly id: string;
  readonly records: RunRecords;
  readonly #files: Files;
  readonly #table: string;
  readonly #clock: Clock;

  constructor(
    id: string,
    records: RunRecords,
    files: Files,
    table: string,
    clock: Clock,
  ) {
    this.id = id;
    this.records = records;
    this.#table = table;
    this.#files = files;
    this.#clock = clock;
  }

  readonly stamp: TakeStamp = () => ({
    runId: this.id,
    time: this.#clock().toISOString(),
  });

  get isFinished(): boolean {
    return this.#files.runs.entries.some(
      ({ runId, event }) =>
        runId === this.id && (event === "finished" || event === "listed"),
    );
  }

  countChanges(): ChangeCount {
    return this.records.journal.countChangesOf(this.id);
  }

  async remember(pair: SyncedTexts): Promise<void> {
    const known = this.#files.texts.entries.findLast(
      (entry) =>
        entry.table === this.#table && pairKey(entry) === pairKey(pair),
    );
    if (known?.note === pair.note && known.goal === pair.goal) return;
    await this.#files.texts.append({
      ...this.stamp(),
      table: this.#table,
      ...pair,
    });
  }

  async stop(
    reason: string,
    { failures, alsoChanged }: DoneBefore,
  ): Promise<void> {
    for (const issue of failures)
      await this.#files.issues.append({
        ...this.stamp(),
        question: null,
        issue,
      });
    await this.#files.runs.append({
      event: "stopped",
      ...this.stamp(),
      reason,
      alsoChanged,
    });
  }

  async finish(result: SyncResult): Promise<void> {
    const { counts, issues, deferred, report, alsoChanged } = result;
    await this.#list(result, result.onlyProject === null);
    await this.#files.runs.append({
      event: "finished",
      ...this.stamp(),
      ...counts,
      openIssues: issues.length,
      deferredIssues: deferred.length,
      alsoChanged,
      report,
      unknownDecisions: result.unknownDecisions,
    });
  }

  async finishChoice(listing: Listing, report: PlanReport): Promise<void> {
    await this.#list(listing, true);
    await this.#files.runs.append({
      event: "listed",
      ...this.stamp(),
      openIssues: listing.issues.length,
      deferredIssues: listing.deferred.length,
      report,
    });
  }

  async #list(
    { issues, deferred }: Listing,
    isEveryIssue: boolean,
  ): Promise<void> {
    const listed = [
      ...issues.map((issue) => ({ question: null, issue })),
      ...deferred.map(({ issue, question }) => ({ question, issue })),
    ];
    for (const entry of listed)
      await this.#files.issues.append({ ...this.stamp(), ...entry });
    const { ids } = this.records;
    const keys = listed.map(({ issue }) => issue.key);
    await ids.nameAll(keys, this.stamp);
    if (isEveryIssue) await ids.closeAllBut(keys, this.stamp);
  }
}

function isWithinSession(earlier: string, later: string): boolean {
  return Date.parse(later) - Date.parse(earlier) < SESSION_BREAK_MS;
}

function pairKey({ projectId, recordId }: SyncedTexts): string {
  return `${projectId}:${recordId}`;
}

function newRunId(now: Date): string {
  const time = now
    .toISOString()
    .replace(/\.\d+Z$/, "")
    .replaceAll(/[-:]/g, "");
  return `${time}-${crypto.randomUUID().slice(0, 4)}`;
}

function toCounts(entry: Counts): Counts {
  const {
    unchanged,
    updated,
    linked,
    recordsCreated,
    projectsCreated,
    finished,
    failed,
    leftOut = 0,
  } = entry;
  return {
    unchanged,
    updated,
    linked,
    recordsCreated,
    projectsCreated,
    finished,
    failed,
    leftOut,
  };
}

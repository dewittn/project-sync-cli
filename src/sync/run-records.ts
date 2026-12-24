import type { SyncedTexts } from "../planning/input.ts";
import type { PlanReport } from "../planning/plan.ts";
import {
  type ChangeCount,
  Journal,
  type JournalEntry,
  type TakeStamp,
} from "./journal.ts";
import { JsonLines, type RecordsHome } from "./json-lines.ts";
import { type MergeEntry, Merges } from "./merges.ts";
import type {
  AlsoChanged,
  Counts,
  DeferredIssue,
  SyncIssue,
  SyncResult,
} from "./result.ts";

export type Clock = () => Date;
type Stamp = ReturnType<TakeStamp>;

type RunEntry = Stamp &
  (
    | ({ event: "started"; table: string } & RunScope)
    | { event: "stopped"; reason: string }
    | ({ event: "finished" } & Counts & {
          openIssues: number;
          deferredIssues: number;
          alsoChanged: AlsoChanged[];
          report: PlanReport;
        })
  );
type IssueEntry = Stamp & { question: string | null; issue: SyncIssue };
type TextEntry = Stamp & SyncedTexts & { table: string };

export type RunScope = { onlyProject: string | null; syncsStatus: boolean };

export type LastRun = RunScope & {
  runId: string;
  startedAt: string;
  finishedAt: string | null;
  stoppedBecause: string | null;
  counts: Counts | null;
  issues: SyncIssue[];
  deferred: DeferredIssue[];
};

type Files = {
  runs: JsonLines<RunEntry>;
  issues: JsonLines<IssueEntry>;
  journal: JsonLines<JournalEntry>;
  merges: JsonLines<MergeEntry>;
  texts: JsonLines<TextEntry>;
};

export class RunRecords {
  readonly journal: Journal;
  readonly merges: Merges;
  readonly #files: Files;
  readonly #table: string;
  readonly #clock: Clock;

  private constructor(files: Files, table: string, clock: Clock) {
    this.#files = files;
    this.#table = table;
    this.#clock = clock;
    this.journal = new Journal(files.journal, table);
    this.merges = new Merges(files.merges, table);
  }

  static async open(
    home: RecordsHome,
    table: string,
    clock: Clock = () => new Date(),
  ): Promise<RunRecords> {
    const files: Files = {
      runs: await JsonLines.open(home, "runs.jsonl"),
      issues: await JsonLines.open(home, "issues.jsonl"),
      journal: await JsonLines.open(home, "journal.jsonl"),
      merges: await JsonLines.open(home, "merges.jsonl"),
      texts: await JsonLines.open(home, "synced-texts.jsonl"),
    };
    return new RunRecords(files, table, clock);
  }

  syncedTexts(): SyncedTexts[] {
    const latest = new Map(
      this.#files.texts.entries
        .filter(({ table }) => table === this.#table)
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
    const entries = this.#files.runs.entries;
    const started = entries.findLast(({ event }) => event === "started");
    if (started?.event !== "started") return undefined;
    const { runId, time, onlyProject, syncsStatus } = started;
    const end = entries.findLast(
      (entry) => entry.runId === runId && entry.event !== "started",
    );
    const listed = this.#files.issues.entries.filter(
      (entry) => entry.runId === runId,
    );
    return {
      runId,
      startedAt: time,
      onlyProject,
      syncsStatus,
      finishedAt: end?.event === "finished" ? end.time : null,
      stoppedBecause: end?.event === "stopped" ? end.reason : null,
      counts: end?.event === "finished" ? toCounts(end) : null,
      issues: listed
        .filter(({ question }) => question === null)
        .map(({ issue }) => issue),
      deferred: listed.flatMap(({ issue, question }) =>
        question === null ? [] : [{ issue, question }],
      ),
    };
  }

  async startRun(scope: RunScope): Promise<Run> {
    const runId = newRunId(this.#clock());
    const run = new Run(runId, this, this.#files, this.#table, this.#clock);
    await this.#files.runs.append({
      event: "started",
      ...run.stamp(),
      table: this.#table,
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

  async stop(reason: string, failures: SyncIssue[]): Promise<void> {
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
    });
  }

  async finish(result: SyncResult): Promise<void> {
    const { counts, issues, deferred, report, alsoChanged } = result;
    for (const issue of issues)
      await this.#files.issues.append({
        ...this.stamp(),
        question: null,
        issue,
      });
    for (const { issue, question } of deferred)
      await this.#files.issues.append({ ...this.stamp(), question, issue });
    await this.#files.runs.append({
      event: "finished",
      ...this.stamp(),
      ...counts,
      openIssues: issues.length,
      deferredIssues: deferred.length,
      alsoChanged,
      report,
    });
  }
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
  } = entry;
  return {
    unchanged,
    updated,
    linked,
    recordsCreated,
    projectsCreated,
    finished,
    failed,
  };
}

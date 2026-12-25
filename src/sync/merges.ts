import type { JsonLines } from "./json-lines.ts";
import type { MergeIssue } from "./result.ts";
import type { TakeStamp } from "./journal.ts";

export type MergeEntry = {
  id: string;
  runId: string;
  time: string;
  table: string;
} & (
  { event: "started"; issue: MergeIssue } | { event: "finished" | "dropped" }
);

export type StoredMerge = {
  id: string;
  runId: string;
  time: string;
  issue: MergeIssue;
  isFinished: boolean;
};

export class Merges {
  readonly #lines: JsonLines<MergeEntry>;

  readonly #table: string;

  constructor(lines: JsonLines<MergeEntry>, table: string) {
    this.#lines = lines;
    this.#table = table;
  }

  has(id: string): boolean {
    return this.#lines.entries.some(
      (entry) => entry.id === id && entry.table === this.#table,
    );
  }

  latest(): StoredMerge[] {
    const merges = new Map<string, StoredMerge>();
    for (const entry of this.#lines.entries) {
      const { id, runId, time, table } = entry;
      if (table !== this.#table) continue;
      if (entry.event === "started")
        merges.set(id, {
          id,
          runId,
          time,
          issue: entry.issue,
          isFinished: false,
        });
      if (entry.event === "dropped") merges.delete(id);
      if (entry.event === "finished" && merges.has(id))
        merges.get(id)!.isFinished = true;
    }
    const byPair = new Map(
      [...merges.values()].map((merge) => [pairOf(merge.issue), merge]),
    );
    return [...byPair.values()];
  }

  async start(issue: MergeIssue, stamp: TakeStamp): Promise<string> {
    const { runId, time } = stamp();
    const id = `${pairOf(issue)}:${runId}`;
    await this.#lines.append({
      event: "started",
      id,
      runId,
      time,
      table: this.#table,
      issue: { ...issue, key: id },
    });
    return id;
  }

  async end(
    id: string,
    event: "finished" | "dropped",
    stamp: TakeStamp,
  ): Promise<void> {
    await this.#lines.append({
      event,
      id,
      ...stamp(),
      table: this.#table,
    });
  }
}

export function pairOf({ kind, project, record }: MergeIssue): string {
  return `${kind}:${project.id}:${record?.id}`;
}

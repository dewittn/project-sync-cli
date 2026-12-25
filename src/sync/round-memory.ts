import type { Written } from "../nocodb/request-error.ts";
import type { KnownRound, SyncedTexts } from "../planning/input.ts";
import type { RoundToRemember } from "../planning/plan.ts";
import type { ChangeEntry, JournalEntry, TakeStamp } from "./journal.ts";
import type { JsonLines } from "./json-lines.ts";
import type { StoredMerge } from "./merges.ts";
import { isSameId } from "./values.ts";

type Stamped = ReturnType<TakeStamp>;

export type RoundEntry = {
  event: "round";
  table: string;
} & Stamped &
  RoundToRemember;

export type RoundNews = { change: ChangeEntry; written: Written };

export class RoundMemory {
  readonly #lines: JsonLines<JournalEntry>;
  readonly #table: string;

  constructor(lines: JsonLines<JournalEntry>, table: string) {
    this.#lines = lines;
    this.#table = table;
  }

  known(): KnownRound[] {
    const seen = this.#lines.entries.flatMap((entry): KnownRound[] => {
      if (entry.event !== "round" || entry.table !== this.#table) return [];
      const { projectId, of, recordId, endedAt } = entry;
      const end = endedAt ? "written" : null;
      return [{ projectId, repeating: of, recordId, end, endedAt, move: null }];
    });
    const written = this.#changes().flatMap(
      ({ change, written: said }): KnownRound[] => {
        const { projectId, recordId, round } = change;
        const { of, endedAt, before, status } = round!;
        const isEnd = endedAt !== null && said !== "no";
        const end = said === "yes" ? "written" : "unclear";
        return [
          {
            projectId: projectId!,
            repeating: of,
            recordId,
            end: isEnd ? end : null,
            endedAt: isEnd ? endedAt : null,
            move: said === "no" ? null : { before, status },
          },
        ];
      },
    );
    return [...seen, ...written];
  }

  hasMovedSince({
    projectId,
    recordId,
    runId,
    time,
  }: Stamped & Pick<SyncedTexts, "projectId" | "recordId">): boolean {
    return this.#changes().some(
      ({ change }) =>
        change.projectId === projectId &&
        isSameId(change.recordId, recordId) &&
        !["", projectId].includes(change.round!.before.projectId) &&
        change.runId !== runId &&
        change.time >= time,
    );
  }

  hasLeftSince({ issue, runId, time }: StoredMerge): boolean {
    const { project, record } = issue;
    return this.#changes().some(
      ({ change, written }) =>
        written === "yes" &&
        change.round!.before.projectId === project.id &&
        change.projectId !== project.id &&
        isSameId(change.recordId, record?.id) &&
        change.runId !== runId &&
        change.time >= time,
    );
  }

  newsIn(runs: ReadonlySet<string>): RoundNews[] {
    const latest = new Map<string, RoundNews>();
    for (const news of this.#changes()) {
      const { change, written } = news;
      const { action, projectId, recordId, round, runId } = change;
      if (action !== "update" || written === "no" || !runs.has(runId)) continue;
      const key = JSON.stringify([
        projectId,
        recordId,
        round!.status,
        round!.endedAt,
      ]);
      latest.delete(key);
      latest.set(key, news);
    }
    return [...latest.values()];
  }

  async remember(rounds: RoundToRemember[], stamp: TakeStamp): Promise<void> {
    const known = this.known();
    for (const { projectId, of, recordId, endedAt } of rounds) {
      const isKnown = known.some(
        (one) =>
          one.projectId === projectId &&
          (recordId === null || isSameId(one.recordId, recordId)) &&
          (!endedAt || (one.end === "written" && one.endedAt === endedAt)),
      );
      if (isKnown) continue;
      await this.#lines.append({
        event: "round",
        ...stamp(),
        table: this.#table,
        projectId,
        of,
        recordId,
        endedAt,
      });
    }
  }

  #changes(): RoundNews[] {
    const changes = new Map<string, RoundNews>();
    for (const entry of this.#lines.entries) {
      if (entry.event === "change" && entry.round) {
        if (entry.table === this.#table)
          changes.set(entry.id, { change: entry, written: "maybe" });
        continue;
      }
      if (entry.event !== "result") continue;
      const news = changes.get(entry.changeId);
      if (news) news.written = entry.written;
    }
    return [...changes.values()];
  }
}

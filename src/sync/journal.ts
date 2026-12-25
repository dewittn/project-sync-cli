import type { Written } from "../nocodb/request-error.ts";
import type { RecordId } from "../planning/plan.ts";
import type { Choice, ChoiceEntry, StoredChoice } from "./choices.ts";
import type { JsonLines } from "./json-lines.ts";
import type { Change, SyncIssue, Values } from "./result.ts";
import type { RoundEntry } from "./round-memory.ts";
import { isSameId } from "./values.ts";

type Stamp = { runId: string; time: string };
export type TakeStamp = () => Stamp;

export type ChangeEntry = { event: "change"; id: string } & Stamp &
  Change & { table: string };

type LeftOutEntry = { event: "left out"; table: string } & Stamp & Change;

export type JournalEntry =
  | ChangeEntry
  | LeftOutEntry
  | ({
      event: "created";
      changeId: string;
      side: Change["side"];
      id: RecordId;
      title: string;
    } & Stamp)
  | ({
      event: "result";
      changeId: string;
      written: Written;
      problem: string | null;
    } & Stamp)
  | ({ event: "settled"; changeId: string } & Stamp)
  | RoundEntry
  | ChoiceEntry;

type AboutChange = Exclude<
  JournalEntry,
  ChangeEntry | LeftOutEntry | RoundEntry | ChoiceEntry
>;

export type ChangeCount = { made: number; unclear: number };

export type ChoiceChange = { change: ChangeEntry; written: Written };

export type OpenCreation = {
  change: ChangeEntry;
  createdId: RecordId | undefined;
};

export class Journal {
  readonly #lines: JsonLines<JournalEntry>;

  readonly #table: string;

  constructor(lines: JsonLines<JournalEntry>, table: string) {
    this.#lines = lines;
    this.#table = table;
  }

  openCreations(): OpenCreation[] {
    const creations = new Map<string, OpenCreation>();
    for (const entry of this.#lines.entries) {
      if (entry.event === "change") {
        if (entry.action === "create" && entry.table === this.#table)
          creations.set(entry.id, {
            change: entry,
            createdId: undefined,
          });
        continue;
      }
      if (!("changeId" in entry)) continue;
      const creation = creations.get(entry.changeId);
      if (!creation) continue;
      if (entry.event === "created") creation.createdId = entry.id;
      if (isClosing(entry, creation)) creations.delete(entry.changeId);
    }
    return [...creations.values()];
  }

  createdProjectIds(): Set<string> {
    return new Set(
      this.#lines.entries.flatMap((entry) =>
        entry.event === "created" && entry.side === "things"
          ? [String(entry.id)]
          : [],
      ),
    );
  }

  createdFor({
    projectId,
    recordId,
  }: Pick<Change, "projectId" | "recordId">): Set<string> {
    const about = new Set<string>();
    const created = new Set<string>();
    for (const entry of this.#lines.entries) {
      if (entry.event === "change" && entry.table === this.#table) {
        const isAbout =
          entry.side === "nocodb"
            ? entry.projectId === projectId
            : isSameId(entry.recordId, recordId);
        if (entry.action === "create" && isAbout) about.add(entry.id);
      }
      if (entry.event === "created" && about.has(entry.changeId))
        created.add(String(entry.id));
    }
    return created;
  }

  changesFor({ id, choice }: StoredChoice): ChoiceChange[] {
    const { entries } = this.#lines;
    const start = entries.findIndex(
      (entry) => entry.event === "chosen" && entry.id === id,
    );
    const changes = new Map<string, ChoiceChange>();
    for (const entry of entries.slice(start)) {
      if (entry.event === "change" && isAboutChoice(entry, choice))
        changes.set(entry.id, { change: entry, written: "maybe" });
      if (entry.event !== "result" && entry.event !== "created") continue;
      const known = changes.get(entry.changeId);
      if (!known) continue;
      if (entry.event === "result") known.written = entry.written;
      else if (entry.runId === known.change.runId) known.written = "yes";
    }
    return [...changes.values()];
  }

  failedChanges({
    project,
    record,
    why,
  }: Pick<SyncIssue, "project" | "record" | "why">): ChangeEntry[] {
    const changes = new Map<string, ChangeEntry>();
    const failed: ChangeEntry[] = [];
    for (const entry of this.#lines.entries) {
      if (entry.event === "change" && entry.table === this.#table)
        changes.set(entry.id, entry);
      if (entry.event !== "result" || !entry.problem) continue;
      const change = changes.get(entry.changeId);
      const isAbout =
        change &&
        (project
          ? change.projectId === project.id
          : isSameId(change.recordId, record?.id));
      if (isAbout && why.includes(entry.problem)) failed.push(change);
    }
    const lastRun = failed.at(-1)?.runId;
    return failed.filter(({ runId }) => runId === lastRun);
  }

  countChangesFor(stored: StoredChoice): ChangeCount {
    const written = this.changesFor(stored).map((one) => one.written);
    return {
      made: written.filter((one) => one === "yes").length,
      unclear: written.filter((one) => one === "maybe").length,
    };
  }

  countChangesOf(run: string): ChangeCount {
    const open = new Set<string>();
    let made = 0;
    for (const entry of this.#lines.entries) {
      if (entry.runId !== run) continue;
      if (entry.event === "change") open.add(entry.id);
      if (entry.event !== "result" || entry.written === "maybe") continue;
      open.delete(entry.changeId);
      if (entry.written === "yes") made++;
    }
    return { made, unclear: open.size };
  }

  prepare(change: Change, stamp: TakeStamp): JournaledWrite {
    const count = this.#lines.entries.filter(
      ({ event }) => event === "change",
    ).length;
    return new JournaledWrite(
      this.#lines,
      change,
      this.#table,
      stamp,
      count + 1,
    );
  }

  async addCreated(
    { change }: OpenCreation,
    id: RecordId,
    stamp: TakeStamp,
  ): Promise<void> {
    const { side, title } = change;
    await this.#lines.append({
      event: "created",
      changeId: change.id,
      ...stamp(),
      side,
      id,
      title,
    });
  }

  get file(): string {
    return this.#lines.name;
  }

  async leaveOut(change: Change, stamp: TakeStamp): Promise<void> {
    await this.#lines.append({
      event: "left out",
      ...stamp(),
      table: this.#table,
      ...change,
    });
  }

  leftOutIn(runs: ReadonlySet<string>): Change[] {
    const latest = new Map<string, Change>();
    for (const entry of this.#lines.entries) {
      if (entry.event !== "left out" || !runs.has(entry.runId)) continue;
      const {
        event: _event,
        runId: _run,
        time: _time,
        table: _table,
        ...change
      } = entry;
      const { action, projectId, recordId } = change;
      const about = action === "create" ? recordId : projectId;
      const key = JSON.stringify([action, about, Object.keys(change.new)]);
      latest.delete(key);
      latest.set(key, change);
    }
    return [...latest.values()];
  }

  async settle(changeId: string, stamp: TakeStamp): Promise<void> {
    await this.#lines.append({ event: "settled", changeId, ...stamp() });
  }
}

export class JournaledWrite {
  readonly #lines: JsonLines<JournalEntry>;
  readonly #change: Change;
  readonly #table: string;
  readonly #stamp: TakeStamp;
  readonly #number: number;
  #sent: ChangeEntry | undefined;

  constructor(
    lines: JsonLines<JournalEntry>,
    change: Change,
    table: string,
    stamp: TakeStamp,
    number: number,
  ) {
    this.#lines = lines;
    this.#change = change;
    this.#table = table;
    this.#stamp = stamp;
    this.#number = number;
  }

  get sent(): ChangeEntry | undefined {
    return this.#sent;
  }

  async start(old: Values, next: Values): Promise<void> {
    const stamp = this.#stamp();
    const entry: ChangeEntry = {
      event: "change",
      id: `${stamp.runId}-${this.#number}`,
      ...stamp,
      table: this.#table,
      ...this.#change,
      old,
      new: next,
    };
    await this.#lines.append(entry);
    this.#sent = entry;
  }

  async created(id: RecordId): Promise<void> {
    if (!this.#sent) return;
    const { id: changeId, side, title } = this.#sent;
    await this.#lines.append({
      event: "created",
      changeId,
      ...this.#stamp(),
      side,
      id,
      title,
    });
  }

  async end(written: Written, problem: string | null): Promise<void> {
    if (!this.#sent) return;
    await this.#lines.append({
      event: "result",
      changeId: this.#sent.id,
      ...this.#stamp(),
      written,
      problem,
    });
  }
}

function isAboutChoice(
  { projectId, recordId }: ChangeEntry,
  { project, record }: Choice,
): boolean {
  return project
    ? projectId === project.id
    : isSameId(recordId, record?.id ?? null);
}

function isClosing(entry: AboutChange, { change }: OpenCreation): boolean {
  if (entry.event === "settled") return true;
  if (entry.event !== "result") return false;
  if (entry.written === "no") return true;
  return change.side === "nocodb" && entry.problem === null;
}

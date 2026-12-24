import type { Written } from "../nocodb/request-error.ts";
import type { RecordId } from "../planning/plan.ts";
import type { JsonLines } from "./json-lines.ts";
import type { Change, Values } from "./result.ts";

type Stamp = { runId: string; time: string };
export type TakeStamp = () => Stamp;

export type ChangeEntry = { event: "change"; id: string } & Stamp &
  Change & { table: string };

export type JournalEntry =
  | ChangeEntry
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
  | ({ event: "settled"; changeId: string } & Stamp);

export type ChangeCount = { made: number; unclear: number };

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

function isClosing(
  entry: Exclude<JournalEntry, ChangeEntry>,
  { change }: OpenCreation,
): boolean {
  if (entry.event === "settled") return true;
  if (entry.event !== "result") return false;
  if (entry.written === "no") return true;
  return change.side === "nocodb" && entry.problem === null;
}

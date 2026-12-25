import type { TakeStamp } from "./journal.ts";
import type { JsonLines } from "./json-lines.ts";

export type Facts = Record<string, string>;

export type IdEntry = ReturnType<TakeStamp> & { table: string; id: string } & (
    | { event: "named"; key: string }
    | { event: "shown"; facts: Facts }
    | { event: "closed" }
  );

type Named = { key: string; isOpen: boolean; shown: Facts | undefined };

export class IssueIds {
  readonly #lines: JsonLines<IdEntry>;
  readonly #table: string;
  readonly #letter: "i" | "t";

  constructor(lines: JsonLines<IdEntry>, table: string, letter: "i" | "t") {
    this.#lines = lines;
    this.#table = table;
    this.#letter = letter;
  }

  idOf(key: string): string | undefined {
    for (const [id, named] of this.#read())
      if (named.isOpen && named.key === key) return id;
    return undefined;
  }

  openKeys(): Set<string> {
    const open = [...this.#read().values()].filter(({ isOpen }) => isOpen);
    return new Set(open.map(({ key }) => key));
  }

  wasGiven(id: string): boolean {
    return this.#read().has(id);
  }

  shown(id: string): Facts | undefined {
    return this.#read().get(id)?.shown;
  }

  async nameAll(keys: string[], stamp: TakeStamp): Promise<void> {
    const open = this.openKeys();
    for (const key of new Set(keys))
      if (!open.has(key))
        await this.#append({ event: "named", id: this.#nextId(), key }, stamp);
  }

  async closeAllBut(keys: string[], stamp: TakeStamp): Promise<void> {
    const listed = new Set(keys);
    for (const [id, { key, isOpen }] of this.#read())
      if (isOpen && !listed.has(key))
        await this.#append({ event: "closed", id }, stamp);
  }

  async markShown(id: string, facts: Facts, stamp: TakeStamp): Promise<void> {
    await this.#append({ event: "shown", id, facts }, stamp);
  }

  #append(
    entry:
      | { event: "named"; id: string; key: string }
      | { event: "shown"; id: string; facts: Facts }
      | { event: "closed"; id: string },
    stamp: TakeStamp,
  ): Promise<void> {
    return this.#lines.append({ ...stamp(), table: this.#table, ...entry });
  }

  #nextId(): string {
    const numbers = this.#lines.entries.map(({ id }) => Number(id.slice(1)));
    return `${this.#letter}${numbers.reduce((most, one) => Math.max(most, one), 0) + 1}`;
  }

  #read(): Map<string, Named> {
    const ids = new Map<string, Named>();
    for (const entry of this.#lines.entries) {
      if (entry.table !== this.#table) continue;
      if (entry.event === "named")
        ids.set(entry.id, { key: entry.key, isOpen: true, shown: undefined });
      const named = ids.get(entry.id);
      if (!named) continue;
      if (entry.event === "shown") named.shown = entry.facts;
      if (entry.event === "closed") named.isOpen = false;
    }
    return ids;
  }
}

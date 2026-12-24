import type { OpenProject, ThingsProjects } from "../things/projects.ts";
import { compareText, groupBy } from "./order.ts";
import type { AnyProject, Holder } from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { compareTitles, type Similarity } from "./similarity.ts";
import { cleanText } from "./texts.ts";
import { type ReadTitle, readTitle } from "./titles.ts";

export type TitledRecord = { record: SyncRecord; title: string };

export class Pairs {
  readonly projects: AnyProject[];
  readonly titled: TitledRecord[];
  readonly #carriers: Map<string, SyncRecord[]>;
  readonly #byTitle: Map<string, TitledRecord[]>;
  readonly #byLetters: Map<string, TitledRecord[]>;
  readonly #wanting: OpenProject[];
  readonly #links = new Map<SyncRecord, OpenProject>();
  readonly #linked = new Set<string>();
  readonly #compared = new Map<string, Similarity>();
  readonly #read = new Map<string, ReadTitle>();

  constructor(
    things: ThingsProjects,
    records: SyncRecord[],
    ignoredProjects: string[],
  ) {
    this.projects = listProjects(things);
    this.#carriers = groupBy(
      records.filter(({ projectId }) => projectId !== ""),
      ({ projectId }) => projectId,
    );
    const open = new Map(things.open.map((project) => [project.id, project]));
    this.titled = records.map((record) => ({
      record,
      title: this.#titleAfterRun(record, open.get(record.projectId)),
    }));
    this.#byTitle = groupBy(
      this.titled,
      ({ title }) => this.#readOnce(title).normalized,
    );
    this.#byLetters = groupBy(this.titled, ({ title }) =>
      this.#lettersOf(title),
    );
    this.#wanting = things.open.filter(({ id }) => !this.#carriers.has(id));
    this.#findLinks(new Set(ignoredProjects));
  }

  carriersOf({ id }: OpenProject): SyncRecord[] {
    return this.#carriers.get(id) ?? [];
  }

  withTitle(title: string): TitledRecord[] {
    return this.#byTitle.get(this.#readOnce(title).normalized) ?? [];
  }

  withLetters(title: string): TitledRecord[] {
    return this.#byLetters.get(this.#lettersOf(title)) ?? [];
  }

  isSameTitle(one: string, other: string): boolean {
    return this.#readOnce(one).normalized === this.#readOnce(other).normalized;
  }

  hasSameLetters(one: string, other: string): boolean {
    return this.#lettersOf(one) === this.#lettersOf(other);
  }

  compare(one: string, other: string): Similarity {
    const [first, second] = [one, other].toSorted(compareText);
    const pair = JSON.stringify([first, second]);
    const known = this.#compared.get(pair);
    if (known) return known;
    const similarity = compareTitles(
      this.#readOnce(one),
      this.#readOnce(other),
    );
    this.#compared.set(pair, similarity);
    return similarity;
  }

  rivalsOf({ id, title }: OpenProject): OpenProject[] {
    return this.#wanting.filter(
      (other) => other.id !== id && this.hasSameLetters(title, other.title),
    );
  }

  isLinked(record: SyncRecord, { id }: OpenProject): boolean {
    return this.#links.get(record)?.id === id;
  }

  holderOf(record: SyncRecord): Holder | null {
    const projectId = record.projectId || this.#links.get(record)?.id;
    if (!projectId) return null;
    const project = this.projects.find(({ id }) => id === projectId);
    return { projectId, state: project?.state ?? "missing" };
  }

  hasRecord(projectId: string): boolean {
    return this.#linked.has(projectId) || this.#carriers.has(projectId);
  }

  #findLinks(ignored: Set<string>): void {
    const byTitle = groupBy(
      this.#wanting,
      ({ title }) => this.#readOnce(title).normalized,
    );
    for (const [title, [project, ...rivals]] of byTitle) {
      const [match, ...more] = this.withTitle(title);
      if (!title || !project || !match || rivals.length || more.length)
        continue;
      if (ignored.has(project.id)) continue;
      if (match.record.projectId || match.record.isClosed) continue;
      this.#links.set(match.record, project);
      this.#linked.add(project.id);
    }
  }

  #lettersOf(title: string): string {
    const { joined, normalized } = this.#readOnce(title);
    return joined || normalized;
  }

  #readOnce(title: string): ReadTitle {
    const known = this.#read.get(title);
    if (known) return known;
    const read = readTitle(title);
    this.#read.set(title, read);
    return read;
  }

  #titleAfterRun(record: SyncRecord, project?: OpenProject): string {
    const isRenamed =
      project &&
      !record.isClosed &&
      this.carriersOf(project).length === 1 &&
      cleanText(project.title) !== "";
    return isRenamed ? cleanText(project.title) : record.ref.title;
  }
}

function listProjects(things: ThingsProjects): AnyProject[] {
  const { open, closed, setAside } = things;
  return [
    ...open.map(({ id, title }) => ({ id, title, state: "open" as const })),
    ...closed.map(({ id, title, state }) => ({ id, title, state })),
    ...setAside.map(({ id, title, reason }) => ({ id, title, state: reason })),
  ];
}

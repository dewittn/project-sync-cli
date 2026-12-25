import type { OpenProject, ThingsProjects } from "../things/projects.ts";
import type { IgnoreList } from "./input.ts";
import { compareText, groupBy } from "./order.ts";
import type { AnyProject, Holder, ProjectRef } from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { isClosedRound, type Round, type Rounds } from "./rounds.ts";
import { compareTitles, type Similarity } from "./similarity.ts";
import { cleanText } from "./texts.ts";
import { lettersIn, type ReadTitle, readTitle } from "./titles.ts";

export type TitledRecord = { record: SyncRecord; title: string };

type StaysClosed = (project: Round, record: SyncRecord) => boolean;

export class Pairs {
  readonly projects: AnyProject[];
  readonly titled: TitledRecord[];
  readonly #carriers: Map<string, SyncRecord[]>;
  readonly #byTitle: Map<string, TitledRecord[]>;
  readonly #byLetters: Map<string, TitledRecord[]>;
  readonly #wanting: OpenProject[];
  readonly #rounds: Rounds;
  readonly #staysClosed: StaysClosed;
  readonly #links = new Map<SyncRecord, Round>();
  readonly #linked = new Set<string>();
  readonly #compared = new Map<string, Similarity>();
  readonly #read = new Map<string, ReadTitle>();

  constructor(
    things: ThingsProjects,
    records: SyncRecord[],
    ignored: IgnoreList,
    rounds: Rounds,
    staysClosed: StaysClosed,
  ) {
    this.#rounds = rounds;
    this.#staysClosed = staysClosed;
    this.projects = listProjects(things);
    this.#carriers = groupBy(
      records.filter(({ projectId }) => projectId !== ""),
      ({ projectId }) => rounds.keyOf(projectId),
    );
    const open = new Map(things.open.map((project) => [project.id, project]));
    this.titled = records.map((record) => ({
      record,
      title: this.#titleAfterRun(
        record,
        open.get(rounds.currentFor(record.projectId)?.id ?? record.projectId),
      ),
    }));
    this.#byTitle = groupBy(
      this.titled,
      ({ title }) => this.#readOnce(title).normalized,
    );
    this.#byLetters = groupBy(this.titled, ({ title }) =>
      this.#lettersOf(title),
    );
    this.#wanting = things.open.filter(
      (project) =>
        !rounds.isEarlier(project) && !this.carriersOf(project).length,
    );
    this.#findLinks(new Set(ignored.projects));
    this.#linkClosedRounds(new Set(ignored.records.map(String)));
  }

  carriersOf({ id }: ProjectRef): SyncRecord[] {
    return this.#carriers.get(this.#rounds.keyOf(id)) ?? [];
  }

  isEarlierRound(project: Round): boolean {
    return this.#rounds.isEarlier(project);
  }

  isRound({ id }: ProjectRef): boolean {
    return this.#rounds.repeatingOf(id) !== undefined;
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

  rivalsOf({ id, title }: ProjectRef): OpenProject[] {
    return this.#wanting.filter(
      (other) => other.id !== id && this.hasSameLetters(title, other.title),
    );
  }

  isLinked(record: SyncRecord, { id }: ProjectRef): boolean {
    return this.#links.get(record)?.id === id;
  }

  holderOf(record: SyncRecord): Holder | null {
    const carried = record.projectId || this.#links.get(record)?.id;
    if (!carried) return null;
    const projectId = this.#rounds.currentFor(carried)?.id ?? carried;
    const project = this.projects.find(({ id }) => id === projectId);
    return { projectId, state: project?.state ?? "missing" };
  }

  hasRecord(projectId: string): boolean {
    const current = this.#rounds.currentFor(projectId);
    if (current && current.id !== projectId) return true;
    const key = this.#rounds.keyOf(projectId);
    return this.#linked.has(key) || this.#carriers.has(key);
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
      if (match.record.projectId) continue;
      if (match.record.isClosed && !this.isRound(project)) continue;
      this.#link(match.record, project);
    }
  }

  hasRivals({ id, title }: Round): boolean {
    const others = this.#rounds.currents.filter(
      (other) => isClosedRound(other) && !this.carriersOf(other).length,
    );
    return [...this.#wanting, ...others].some(
      (other) => other.id !== id && this.hasSameLetters(title, other.title),
    );
  }

  #linkClosedRounds(ignored: Set<string>): void {
    for (const round of this.#rounds.currents) {
      if (!isClosedRound(round) || this.carriersOf(round).length) continue;
      if (!cleanText(round.title) || this.hasRivals(round)) continue;
      const [match, ...more] = this.withTitle(round.title);
      if (!match || more.length || match.record.projectId) continue;
      if (ignored.has(String(match.record.ref.id))) continue;
      this.#link(match.record, round);
    }
  }

  #link(record: SyncRecord, project: Round): void {
    this.#links.set(record, project);
    this.#linked.add(this.#rounds.keyOf(project.id));
  }

  #lettersOf(title: string): string {
    return lettersIn(this.#readOnce(title));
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
      !this.#staysClosed(project, record) &&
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

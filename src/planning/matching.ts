import type { ClosedProject, OpenProject } from "../things/projects.ts";
import type { PlanningInput } from "./input.ts";
import { compareIds } from "./order.ts";
import type { Pairs, TitledRecord } from "./pairs.ts";
import type { Candidate, Holder, ProjectRef, RecordRef } from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import type { Round } from "./rounds.ts";
import { cleanText } from "./texts.ts";

type UnsureKind = "unmatched_project" | "ambiguous_match" | "uuid_conflict";

type Foresee = (
  project: Round,
  record: SyncRecord,
) => Pick<Candidate, "asRound">;

export type ClosedRoundMatch =
  | Extract<Match, { decision: "issue" }>
  | { decision: "update" | "link"; record: SyncRecord };

export type Match =
  | { decision: "update" | "link" | "leave alone"; record: SyncRecord }
  | { decision: "create" | "ignored" | "untitled" | "earlier round" }
  | {
      decision: "issue";
      kind: UnsureKind;
      why: string;
      candidates: Candidate[];
      otherProjects: ProjectRef[];
    };

type UnsureMatch = Extract<Match, { decision: "issue" }>;

const MAX_CANDIDATES = 5;
const STATES_THAT_KEEP: Holder["state"][] = ["open", "repeating"];

export class Matcher {
  readonly #pairs: Pairs;
  readonly #ignored: Set<string>;
  readonly #ignoredRecords: Set<string>;
  readonly #threshold: number;
  readonly #foresee: Foresee;

  constructor(
    pairs: Pairs,
    { ignored, limits }: Pick<PlanningInput, "ignored" | "limits">,
    foresee: Foresee,
  ) {
    this.#foresee = foresee;
    this.#ignoredRecords = new Set(ignored.records.map(String));
    this.#pairs = pairs;
    this.#ignored = new Set(ignored.projects);
    this.#threshold = limits.similarityThreshold;
  }

  match(project: OpenProject): Match {
    if (this.#pairs.isEarlierRound(project))
      return { decision: "earlier round" };
    const [own, ...others] = this.#pairs.carriersOf(project);
    if (own && others.length) return this.#raiseSeveralCarriers(project);
    if (own) {
      const isLeft = own.isClosed && own.projectId === project.id;
      return { decision: isLeft ? "leave alone" : "update", record: own };
    }
    if (this.#ignored.has(project.id)) return { decision: "ignored" };
    if (!cleanText(project.title)) return { decision: "untitled" };
    return this.#matchByTitle(project);
  }

  matchClosedRound(project: ClosedProject): ClosedRoundMatch | undefined {
    const [own, ...others] = this.#pairs.carriersOf(project);
    if (own && others.length) return this.#raiseSeveralCarriers(project);
    if (own)
      return this.#isIgnored(own)
        ? undefined
        : { decision: "update", record: own };
    if (!cleanText(project.title) || this.#pairs.hasRivals(project))
      return undefined;
    const sameTitle = this.#pairs.withTitle(project.title);
    const [first, ...more] = sameTitle;
    if (first && this.#pairs.isLinked(first.record, project))
      return { decision: "link", record: first.record };
    const isAnyFree = sameTitle.some(
      ({ record }) => !record.projectId && !this.#isIgnored(record),
    );
    if (!more.length || !isAnyFree) return undefined;
    return raise(
      "ambiguous_match",
      describeCrowd(1, sameTitle.length, true),
      this.#rank(project, sameTitle),
    );
  }

  #isIgnored({ ref }: SyncRecord): boolean {
    return this.#ignoredRecords.has(String(ref.id));
  }

  #raiseSeveralCarriers(project: OpenProject): UnsureMatch {
    const carriers = this.#pairs.carriersOf(project);
    const carriedBeside = ({ id }: RecordRef) =>
      carriers.map(({ ref }) => ref).filter((ref) => ref.id !== id);
    const whose = this.#pairs.isRound(project)
      ? "the UUID of a round of this repeating project"
      : "this project's UUID";
    return raise(
      "ambiguous_match",
      `${carriers.length} records carry ${whose}.`,
      this.#rank(
        project,
        this.#pairs.titled.filter(({ record }) => carriers.includes(record)),
      ).map((one) => ({ ...one, clears: carriedBeside(one.record) })),
    );
  }

  #matchByTitle(project: OpenProject): Match {
    const sameTitle = this.#pairs.withTitle(project.title);
    const [first, ...more] = sameTitle;
    const rivals = this.#pairs
      .rivalsOf(project)
      .filter(
        ({ title }) => !first || this.#pairs.isSameTitle(title, project.title),
      )
      .map(({ id, title }) => ({ id, title }));
    if (first && this.#pairs.isLinked(first.record, project))
      return { decision: "link", record: first.record };

    const similar = this.#findSimilar(project);
    const candidates = [...sameTitle, ...similar];
    if (first && sameTitle.every(({ record }) => record.projectId))
      return raise(
        "uuid_conflict",
        "The record with this title carries another project's UUID.",
        this.#rank(project, candidates, "uuid_conflict"),
      );
    if (!first && similar.length)
      return raise(
        "unmatched_project",
        this.#pairs.withLetters(project.title).length
          ? "No record has this title, but at least one has the same letters, spaced or signed differently."
          : "No record has this title, but at least one that belongs to no project is similar.",
        this.#rank(project, similar),
      );
    if (more.length || rivals.length)
      return raise(
        "ambiguous_match",
        describeCrowd(
          rivals.length + 1,
          sameTitle.length,
          rivals.every(({ title }) =>
            this.#pairs.isSameTitle(title, project.title),
          ),
        ),
        this.#rank(project, candidates),
        rivals,
      );
    if (first) return { decision: "leave alone", record: first.record };
    return { decision: "create" };
  }

  #findSimilar({ title }: OpenProject): TitledRecord[] {
    const sameTitle = this.#pairs.withTitle(title);
    return this.#pairs.titled.filter(
      (one) =>
        !sameTitle.includes(one) &&
        (this.#pairs.hasSameLetters(title, one.title) ||
          (!this.#pairs.holderOf(one.record) &&
            this.#pairs.compare(title, one.title).score >= this.#threshold)),
    );
  }

  #rank(
    project: OpenProject,
    records: TitledRecord[],
    kind?: UnsureKind,
  ): Candidate[] {
    const carriers = this.#pairs.carriersOf(project);
    return records
      .map(({ record, title }) => {
        const holder = carriers.includes(record)
          ? null
          : this.#pairs.holderOf(record);
        return {
          record: { ...record.ref, title },
          ...this.#pairs.compare(project.title, title),
          holder,
          canLink:
            !holder || (kind === "uuid_conflict" && !keepsItsRecord(holder)),
          clears: [],
          ...(this.#pairs.isRound(project)
            ? this.#foresee(project, record)
            : {}),
        };
      })
      .toSorted(
        (a, b) => b.score - a.score || compareIds(a.record.id, b.record.id),
      )
      .slice(0, MAX_CANDIDATES);
  }
}

export function keepsItsRecord({ state }: Holder): boolean {
  return STATES_THAT_KEEP.includes(state);
}

function raise(
  kind: UnsureKind,
  why: string,
  candidates: Candidate[],
  otherProjects: ProjectRef[] = [],
): UnsureMatch {
  return { decision: "issue", kind, why, candidates, otherProjects };
}

function describeCrowd(
  projects: number,
  records: number,
  isSameTitle: boolean,
): string {
  if (projects === 1) return `${records} records have this title.`;
  const matching =
    records === 0
      ? "no record matches"
      : records === 1
        ? "one record matches"
        : `${records} records match`;
  const title = isSameTitle ? "this title" : "this title or its letters";
  return `${projects} open projects have ${title}, and ${matching}.`;
}

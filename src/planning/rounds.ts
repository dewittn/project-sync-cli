import type {
  ClosedProject,
  OpenProject,
  ThingsProjects,
} from "../things/projects.ts";
import type { IgnoreList, KnownRound, PlanningInput } from "./input.ts";
import { compareText, groupBy } from "./order.ts";
import type { RecordId } from "./plan.ts";

export type Round = OpenProject | ClosedProject;

type BackTo = { projectId: string; status: string | null };

export class Rounds {
  readonly known: KnownRound[];
  readonly currents: Round[];
  readonly #things: ThingsProjects;
  readonly #repeatingOf: ReadonlyMap<string, string>;
  readonly #currentOf: ReadonlyMap<string, Round>;

  constructor(
    things: ThingsProjects,
    known: KnownRound[],
    repeatingOf: ReadonlyMap<string, string>,
  ) {
    this.known = known;
    this.#things = things;
    this.#repeatingOf = repeatingOf;
    const existing = [...things.open, ...things.closed].filter(({ id }) =>
      repeatingOf.has(id),
    );
    const byRepeating = groupBy(existing, ({ id }) => repeatingOf.get(id)!);
    this.#currentOf = new Map(
      [...byRepeating].map(([id, rounds]) => [
        id,
        rounds.toSorted(compareRounds).at(-1)!,
      ]),
    );
    this.currents = [...this.#currentOf.values()].toSorted((a, b) =>
      compareText(a.id, b.id),
    );
  }

  repeatingOf(projectId: string): string | undefined {
    return this.#repeatingOf.get(projectId);
  }

  currentFor(projectId: string): Round | undefined {
    const repeating = this.repeatingOf(projectId);
    return repeating === undefined ? undefined : this.#currentOf.get(repeating);
  }

  isEarlier(project: Round): boolean {
    const current = this.currentFor(project.id);
    return current !== undefined && current.id !== project.id;
  }

  keyOf(projectId: string): string {
    const repeating = this.repeatingOf(projectId);
    return repeating === undefined ? projectId : `rounds of ${repeating}`;
  }

  find(projectId: string): Round | undefined {
    const { open, closed } = this.#things;
    return [...open, ...closed].find(({ id }) => id === projectId);
  }

  goBack(
    current: Round,
    projectId: string,
    recordId: RecordId,
    status: string | null,
  ): BackTo | null {
    if (!projectId || projectId === current.id || this.find(projectId))
      return null;
    const back = { projectId, status };
    let isUntouched = true;
    const known = this.known.filter(
      (one) => String(one.recordId) === String(recordId),
    );
    for (const { projectId: to, move, end } of known.toReversed()) {
      if (to !== back.projectId || !move) continue;
      const { before } = move;
      const isInPlace = before.projectId === to;
      if (isInPlace && end === "unclear" && before.status === back.status)
        continue;
      isUntouched &&= move.status === back.status;
      if (isUntouched) back.status = before.status;
      back.projectId = before.projectId;
      if (!before.projectId || this.find(before.projectId)) break;
    }
    const isBack =
      back.projectId === current.id ||
      this.#wasDeletedAfter(projectId, current);
    return isBack ? back : null;
  }

  #wasDeletedAfter(projectId: string, current: Round): boolean {
    const deleted = this.#things.setAside.find(({ id }) => id === projectId);
    return (
      deleted?.round !== undefined &&
      deleted.round.of === current.round?.of &&
      deleted.round.createdAt > current.round.createdAt
    );
  }

  knownOf(projectId: string, recordId: RecordId): KnownRound[] {
    return this.known.filter(
      (one) =>
        one.projectId === projectId &&
        String(one.recordId) === String(recordId),
    );
  }

  hasLeftSince(
    projectId: string,
    recordId: RecordId,
    since: KnownRound,
  ): boolean {
    return this.known
      .slice(this.known.indexOf(since) + 1)
      .some(
        (one) =>
          String(one.recordId) === String(recordId) &&
          one.move?.before.projectId === projectId,
      );
  }

  isKnown(projectId: string): boolean {
    return this.known.some((one) => one.projectId === projectId);
  }
}

export function endOf({ round, closedOn }: ClosedProject): string {
  return round?.closedAt ?? closedOn;
}

export function isClosedRound(round: Round): round is ClosedProject {
  return "state" in round;
}

export function readRounds({
  things,
  knownRounds = [],
  ignored,
}: Pick<PlanningInput, "things" | "knownRounds" | "ignored">): {
  rounds: Rounds;
  ignored: IgnoreList;
  ignoredRounds: Map<string, string>;
} {
  const all = findRepeating(things, knownRounds);
  const never = new Set(ignored.projects.flatMap((id) => all.get(id) ?? []));
  const split = (isIgnored: boolean) =>
    new Map([...all].filter(([, of]) => never.has(of) === isIgnored));
  const ignoredRounds = split(true);
  return {
    rounds: new Rounds(things, knownRounds, split(false)),
    ignored: {
      ...ignored,
      projects: [...new Set([...ignored.projects, ...ignoredRounds.keys()])],
    },
    ignoredRounds,
  };
}

function findRepeating(
  { open, closed, setAside }: ThingsProjects,
  known: KnownRound[],
): Map<string, string> {
  const repeatingOf = new Map(
    known.map(({ projectId, repeating }) => [projectId, repeating]),
  );
  for (const { id, round } of [...open, ...closed, ...setAside])
    if (round) repeatingOf.set(id, round.of);
    else repeatingOf.delete(id);
  for (const repeating of new Set(repeatingOf.values()))
    repeatingOf.set(repeating, repeating);
  return repeatingOf;
}

function compareRounds(a: Round, b: Round): number {
  return (
    compareText(a.round!.createdAt, b.round!.createdAt) ||
    compareText(a.id, b.id)
  );
}

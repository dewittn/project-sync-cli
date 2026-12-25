import type { OpenProject } from "../things/projects.ts";
import type { PlanningInput } from "./input.ts";
import type { Pairs } from "./pairs.ts";
import type { EarlierRoundEntry, Issue, RoundToRemember } from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { findEnd } from "./round-status.ts";
import {
  endOf,
  isClosedRound,
  type readRounds,
  type Rounds,
} from "./rounds.ts";

export function listEarlierRounds(
  open: OpenProject[],
  pairs: Pairs,
  why: ReadonlyMap<string, string>,
): EarlierRoundEntry[] {
  return open
    .filter((project) => pairs.isEarlierRound(project))
    .map((project) => ({
      project: { id: project.id, title: project.title },
      record: pairs.carriersOf(project)[0]?.ref ?? null,
      why: why.get(project.id)!,
    }));
}

export function markRounds(issues: Issue[], rounds: Rounds): Issue[] {
  return issues.map((issue) =>
    rounds.repeatingOf(issue.project.id) === undefined
      ? issue
      : { ...issue, isRound: true },
  );
}

export function listRoundsToRemember(
  records: SyncRecord[],
  { rounds, ignoredRounds }: ReturnType<typeof readRounds>,
  { ignored }: Pick<PlanningInput, "ignored">,
): RoundToRemember[] {
  const ofIgnored = ignored.projects.flatMap((projectId) => {
    const of = ignoredRounds.get(projectId);
    return of === undefined || of === projectId || rounds.isKnown(projectId)
      ? []
      : [{ projectId, of, recordId: null, endedAt: null }];
  });
  const ofRecords = records.flatMap((record) => {
    const { projectId, ref } = record;
    const of = rounds.repeatingOf(projectId);
    if (of === undefined) return [];
    const known = rounds.knownOf(projectId, ref.id);
    const end = endIn(record, rounds);
    const isEndKnown = known.some(
      (one) => one.end === "written" && one.endedAt === end,
    );
    const endedAt = isEndKnown ? null : end;
    return known.length && !endedAt
      ? []
      : [{ projectId, of, recordId: ref.id, endedAt }];
  });
  return [...ofIgnored, ...ofRecords];
}

function endIn(record: SyncRecord, rounds: Rounds): string | null {
  const round = rounds.find(record.projectId);
  if (!round || !isClosedRound(round) || round.state !== "completed")
    return null;
  return findEnd(round, record, rounds) === "written" ? endOf(round) : null;
}

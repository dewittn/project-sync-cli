import { decide, type Decided } from "./decisions.ts";
import type { PlanningInput } from "./input.ts";
import { resolveMapping } from "./mapping.ts";
import type { Candidate, ProjectRef, RecordId, RecordRef } from "./plan.ts";
import { readRecords } from "./records.ts";
import { decideRound, takesRound } from "./round-changes.ts";
import { readRounds } from "./rounds.ts";
import { normalizeTitle } from "./texts.ts";
import { lettersIn, readTitle } from "./titles.ts";

export function planChosenPair(
  input: PlanningInput,
  projectId: string,
  recordId: RecordId | null,
): Decided | undefined {
  const fields = resolveMapping(input.table, input.fieldMappings);
  const { rounds } = readRounds(input);
  const { lastSynced, newRoundStatus } = input;
  const tools = { rounds, fields, lastSynced, newRoundStatus };
  const project = input.things.open.find(({ id }) => id === projectId);
  const round = rounds.currentFor(projectId);
  if (recordId === null)
    return project && decide(project, { decision: "create" }, tools);
  const record = readRecords(input, fields).find(
    ({ ref }) => String(ref.id) === String(recordId),
  );
  if (!record) return undefined;
  if (round?.id === projectId && takesRound(round, record))
    return decideRound(round, "link", record, tools);
  if (!project) return undefined;
  const match = { decision: "link", record } as const;
  const linked = decide(project, match, tools);
  return record.isClosed ? onlyLinked(linked) : linked;
}

function onlyLinked({ decision }: Decided): Decided {
  const { recordChanges } = decision;
  return {
    decision: {
      ...decision,
      recordChanges: recordChanges.filter(({ property }) => property === "id"),
      note: null,
      tags: null,
      texts: null,
    },
    issues: [],
  };
}

export function sameProjectIn(
  input: PlanningInput,
): (one: string, other: string) => boolean {
  const { rounds } = readRounds(input);
  return (one, other) => rounds.keyOf(one) === rounds.keyOf(other);
}

export function findPassedOver(
  input: PlanningInput,
  { record, clears }: Candidate,
  { title }: ProjectRef,
): RecordRef[] {
  const fields = resolveMapping(input.table, input.fieldMappings);
  const others = new Set([record, ...clears].map(({ id }) => id));
  const titles = new Set([title, record.title].map(normalizeTitle));
  titles.delete("");
  const letters = lettersOf(record.title);
  const areTheirOwn = letters !== "" && letters !== lettersOf(title);
  return readRecords(input, fields)
    .filter(({ ref, projectId }) => !projectId && !others.has(ref.id))
    .map(({ ref }) => ref)
    .filter(
      (one) =>
        titles.has(normalizeTitle(one.title)) ||
        (areTheirOwn && lettersOf(one.title) === letters),
    );
}

function lettersOf(title: string): string {
  return lettersIn(readTitle(title));
}

import { Failure } from "../failure.ts";
import { reviewClosedProjects } from "./closed-projects.ts";
import { planClosedRounds } from "./closed-rounds.ts";
import { decide } from "./decisions.ts";
import {
  listEarlierRounds,
  listRoundsToRemember,
  markRounds,
} from "./earlier-rounds.ts";
import type { PlanningInput } from "./input.ts";
import { resolveMapping } from "./mapping.ts";
import { Matcher } from "./matching.ts";
import { Pairs } from "./pairs.ts";
import { planNewThingsProjects } from "./new-things-projects.ts";
import { compareText } from "./order.ts";
import type {
  ClosedRecordEntry,
  DifferentTextsEntry,
  IgnoredEntry,
  Plan,
  ProjectDecision,
} from "./plan.ts";
import { readRecords, type SyncRecord } from "./records.ts";
import { foreseeLink, type RoundTools } from "./round-changes.ts";
import { staysClosed } from "./round-status.ts";
import { readRounds } from "./rounds.ts";
import { haveSameWords } from "./texts.ts";

export function makePlan(input: PlanningInput): Plan {
  const { things, limits, lastSynced, newRoundStatus } = input;
  const fields = resolveMapping(input.table, input.fieldMappings);
  const records = readRecords(input, fields);
  checkReadOnce("project", [
    ...things.open,
    ...things.closed,
    ...things.setAside,
  ]);
  checkReadOnce(
    "record",
    records.map(({ ref }) => ref),
  );

  const open = things.open.toSorted((a, b) => compareText(a.id, b.id));
  const read = readRounds(input);
  const { rounds, ignored } = read;
  const tools = { rounds, fields, lastSynced, newRoundStatus };
  const { pairs, matcher } = matchAll({ ...input, ignored }, records, tools);
  const decided = open.map((project) =>
    decide(project, matcher.match(project), tools),
  );
  const ofOpen = decided.map(({ decision }) => decision);
  const closedRounds = planClosedRounds(matcher, tools);
  const projects = [...ofOpen, ...closedRounds.decisions];
  const earlierRounds = listEarlierRounds(
    open,
    pairs,
    new Map(ofOpen.map(({ project, why }) => [project.id, why])),
  );
  const isEarlier = new Set(earlierRounds.map(({ project }) => project.id));
  const roundsToRemember = listRoundsToRemember(records, read, input);
  const creations = planNewThingsProjects(
    pairs,
    things.areas,
    fields,
    ignored.records,
    input.recordsInDoubt,
    limits,
  );
  const closed = reviewClosedProjects(records, things, ignored, fields, rounds);
  const issues = markRounds(
    [...decided, closedRounds, closed].flatMap((part) => part.issues),
    rounds,
  );

  return {
    projects,
    newThingsProjects: creations.newThingsProjects,
    issues: issues.toSorted((a, b) => compareText(a.key, b.key)),
    report: {
      closedRecords: projects.flatMap(toClosedRecordEntry),
      goneProjects: [...closed.goneProjects, ...closedRounds.goneProjects],
      heldBack: creations.heldBack,
      differentTexts: projects.flatMap(toDifferentTextsEntry),
      ignored: [
        ...projects
          .filter(({ project }) => !isEarlier.has(project.id))
          .flatMap(toIgnoredEntry),
        ...closed.ignored,
        ...creations.ignored,
      ],
      ...(earlierRounds.length ? { earlierRounds } : {}),
    },
    ...(roundsToRemember.length ? { roundsToRemember } : {}),
  };
}

function matchAll(
  input: PlanningInput,
  records: SyncRecord[],
  tools: RoundTools,
): { pairs: Pairs; matcher: Matcher } {
  const { things, ignored } = input;
  const open = things.open.toSorted((a, b) => compareText(a.id, b.id));
  const pairs = new Pairs(
    { ...things, open },
    records,
    ignored,
    tools.rounds,
    (project, record) => staysClosed(project, record, tools),
  );
  const matcher = new Matcher(pairs, input, (project, record) =>
    foreseeLink(project, record, tools),
  );
  return { pairs, matcher };
}

function toClosedRecordEntry(decided: ProjectDecision): ClosedRecordEntry[] {
  const { decision, project, record, why } = decided;
  return decision === "leave alone" && record ? [{ project, record, why }] : [];
}

function toDifferentTextsEntry({
  project,
  record,
  texts,
}: ProjectDecision): DifferentTextsEntry[] {
  if (!record || !texts || haveSameWords(texts.note, texts.goal)) return [];
  const why =
    "The note and the Goal hold different words since the last sync, and neither was edited, so both are left as they are. Make them the same, or edit one of them, and the next sync merges the two.";
  return [{ project, record, why }];
}

function toIgnoredEntry(decided: ProjectDecision): IgnoredEntry[] {
  const { decision, project, record, why } = decided;
  return decision === "leave alone" && !record
    ? [{ project, record, why }]
    : [];
}

function checkReadOnce(kind: string, items: { id: string | number }[]): void {
  const seen = new Set<string>();
  for (const { id } of items) {
    if (seen.has(String(id)))
      throw new Failure(
        `The ${kind} ${id} was read twice, so nothing is planned.`,
      );
    seen.add(String(id));
  }
}

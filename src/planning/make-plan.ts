import { Failure } from "../failure.ts";
import { reviewClosedProjects } from "./closed-projects.ts";
import { decide } from "./decisions.ts";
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
import { readRecords } from "./records.ts";
import { haveSameWords } from "./texts.ts";

export function makePlan(input: PlanningInput): Plan {
  const { things, ignored, limits, lastSynced } = input;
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
  const pairs = new Pairs({ ...things, open }, records, ignored.projects);
  const matcher = new Matcher(pairs, input);
  const decided = open.map((project) =>
    decide(project, matcher.match(project), fields, lastSynced),
  );
  const projects = decided.map(({ decision }) => decision);
  const creations = planNewThingsProjects(
    pairs,
    things.areas,
    fields,
    ignored.records,
    input.recordsInDoubt,
    limits,
  );
  const closed = reviewClosedProjects(records, things, ignored, fields);
  const issues = [...decided, closed].flatMap((part) => part.issues);

  return {
    projects,
    newThingsProjects: creations.newThingsProjects,
    issues: issues.toSorted((a, b) => compareText(a.key, b.key)),
    report: {
      closedRecords: projects.flatMap(toClosedRecordEntry),
      goneProjects: closed.goneProjects,
      heldBack: creations.heldBack,
      differentTexts: projects.flatMap(toDifferentTextsEntry),
      ignored: [
        ...projects.flatMap(toIgnoredEntry),
        ...closed.ignored,
        ...creations.ignored,
      ],
    },
  };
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

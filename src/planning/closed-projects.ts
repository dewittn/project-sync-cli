import type { ClosedProject, ThingsProjects } from "../things/projects.ts";
import type { IgnoreList } from "./input.ts";
import { raiseIssue } from "./issues.ts";
import type { MappedFields } from "./mapping.ts";
import type {
  GoneProjectEntry,
  IgnoredEntry,
  Issue,
  RecordRef,
  RoundChange,
} from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { isClosedRound, type Rounds } from "./rounds.ts";
import { completedStatus } from "./status.ts";

type Outcome = {
  issues: Issue[];
  goneProjects: GoneProjectEntry[];
  ignored: IgnoredEntry[];
};

const WHY_GONE: Record<GoneProjectEntry["state"], string> = {
  canceled: "Its project is canceled in Things.",
  trashed: "Its project is in the Trash in Things.",
  repeating:
    "Its project repeats in Things, and repeating projects are left out.",
  missing: "Its project is no longer in Things.",
};

export function reviewClosedProjects(
  records: SyncRecord[],
  things: ThingsProjects,
  ignored: IgnoreList,
  fields: MappedFields,
  rounds: Rounds,
): Outcome {
  const open = new Set(things.open.map(({ id }) => id));
  const closed = new Map(things.closed.map((project) => [project.id, project]));
  const setAside = new Map(things.setAside.map((item) => [item.id, item]));
  const ignoredProjects = new Set(ignored.projects);
  const ignoredRecords = new Set(ignored.records.map(String));
  const outcome: Outcome = { issues: [], goneProjects: [], ignored: [] };

  for (const record of records) {
    const { projectId, ref, isClosed } = record;
    if (!projectId || isClosed || open.has(projectId)) continue;
    const isIgnored =
      ignoredProjects.has(projectId) || ignoredRecords.has(String(ref.id));
    const current = rounds.currentFor(projectId);
    if (current && !(isIgnored && isClosedRound(current))) continue;
    const project = closed.get(projectId);
    const aside = setAside.get(projectId);
    const title = project?.title ?? aside?.title ?? null;
    if (isIgnored) {
      outcome.ignored.push({
        project: title === null ? null : { id: projectId, title },
        record: ref,
        why: "It is on the ignore list. The project is not open in Things, and the record is still active.",
      });
      continue;
    }
    if (project?.state === "completed") {
      outcome.issues.push(completedIssue(project, record, fields));
      continue;
    }
    const state = project ? "canceled" : (aside?.reason ?? "missing");
    outcome.goneProjects.push(toGoneEntry(projectId, title, state, ref));
  }
  return outcome;
}

export function toGoneEntry(
  projectId: string,
  projectTitle: string | null,
  state: GoneProjectEntry["state"],
  record: RecordRef,
): GoneProjectEntry {
  return { projectId, projectTitle, state, record, why: WHY_GONE[state] };
}

export function completedIssue(
  { id, title, closedOn }: ClosedProject,
  { ref, held }: SyncRecord,
  { status }: MappedFields,
  ofRound?: { why: string; round: RoundChange },
): Issue {
  const proposed = completedStatus(closedOn);
  const hasOption = status.options?.includes(proposed);
  const why = ofRound
    ? `Things marks the round completed on ${closedOn}. ${ofRound.why}`
    : `Things marks the project completed on ${closedOn}, and its record is still active.`;
  return raiseIssue({
    kind: "project_completed",
    project: { id, title },
    record: ref,
    completedOn: closedOn,
    why: hasOption
      ? why
      : `${why} The field "${status.title}" has no option "${proposed}", so no change is offered.`,
    proposal: hasOption
      ? {
          field: status.title,
          property: "status",
          from: held.status,
          to: proposed,
          why: "The year the project was completed.",
        }
      : null,
    ...(ofRound ? { round: ofRound.round } : {}),
  });
}

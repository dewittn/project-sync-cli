import type { OpenProject } from "../things/projects.ts";
import { NO_CHANGES, planChanges, untitledIssue } from "./changes.ts";
import type { SyncedTexts } from "./input.ts";
import { raiseIssue } from "./issues.ts";
import type { MappedFields } from "./mapping.ts";
import type { Match } from "./matching.ts";
import type { Issue, ProjectDecision, Texts } from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { isSameText } from "./texts.ts";

export type Decided = { decision: ProjectDecision; issues: Issue[] };

type UnsureMatch = Match & { decision: "issue" };

const WHY_WRITTEN = {
  create: "No record has this title or a similar one.",
  update: "The record carries the project's UUID.",
  link: "It is the only record with this title, it has no UUID, and no other project wants it.",
};

export function decide(
  project: OpenProject,
  match: Match,
  fields: MappedFields,
  lastSynced: SyncedTexts[],
): Decided {
  switch (match.decision) {
    case "ignored":
      return withoutChanges(
        project,
        "leave alone",
        "The project is on the ignore list and has no record.",
      );
    case "untitled":
      return {
        ...withoutChanges(project, "issue", "The project has no title."),
        issues: [untitledIssue(project, null)],
      };
    case "leave alone":
      return withoutChanges(
        project,
        "leave alone",
        `The project is open, and its record's Status is "${match.record.ref.status}".`,
        match.record,
      );
    case "issue":
      return {
        ...withoutChanges(project, "issue", match.why),
        issues: [raiseUnsureMatch(project, match)],
      };
    case "create":
      return withChanges(project, "create", null, fields);
    case "link":
    case "update":
      return withChanges(
        project,
        match.decision,
        match.record,
        fields,
        findSyncedTexts(lastSynced, project, match.record),
      );
  }
}

function withoutChanges(
  { id, title }: OpenProject,
  decision: ProjectDecision["decision"],
  why: string,
  record: SyncRecord | null = null,
): Decided {
  return {
    decision: {
      project: { id, title },
      decision,
      record: record?.ref ?? null,
      why,
      ...NO_CHANGES,
    },
    issues: [],
  };
}

function withChanges(
  project: OpenProject,
  decision: "create" | "link" | "update",
  record: SyncRecord | null,
  fields: MappedFields,
  lastSynced?: Texts,
): Decided {
  const { changes, issues } = planChanges(project, record, fields, lastSynced);
  const hasChanges =
    changes.recordChanges.length > 0 || changes.note || changes.tags;
  const base = withoutChanges(
    project,
    hasChanges ? decision : "unchanged",
    WHY_WRITTEN[decision],
    record,
  );
  return { decision: { ...base.decision, ...changes }, issues };
}

function raiseUnsureMatch(
  { id, title }: OpenProject,
  { kind, why, candidates, otherProjects }: UnsureMatch,
): Issue {
  const about = { project: { id, title }, why, candidates };
  return kind === "ambiguous_match"
    ? raiseIssue({ kind, ...about, otherProjects })
    : raiseIssue({ kind, ...about });
}

function findSyncedTexts(
  lastSynced: SyncedTexts[],
  project: OpenProject,
  { ref }: SyncRecord,
): Texts | undefined {
  const [first, ...others] = lastSynced.filter(
    ({ projectId, recordId }) =>
      projectId === project.id && String(recordId) === String(ref.id),
  );
  const isCertain = others.every(
    ({ note, goal }) =>
      isSameText(note, first!.note) && isSameText(goal, first!.goal),
  );
  return isCertain ? first : undefined;
}

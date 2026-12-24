import type { Issue, IssueKind, Resolution } from "./plan.ts";

const ALLOWED: Record<IssueKind, Resolution[]> = {
  unmatched_project: ["link", "create", "ignore", "defer"],
  ambiguous_match: ["link", "create", "defer"],
  uuid_conflict: ["link", "create", "defer"],
  project_completed: ["set-status", "ignore", "defer"],
  invalid_value: ["defer"],
  notes_merged: ["keep", "text", "defer"],
};

type Unfinished<T> = T extends Issue
  ? Omit<T, "key" | "allowed" | "record" | "candidates"> &
      Partial<Pick<T, "record" | "candidates">>
  : never;

export function raiseIssue(issue: Unfinished<Issue>): Issue {
  const { record = null, candidates = [] } = issue;
  const about = "property" in issue ? issue.property : record?.id;
  const key = [issue.kind, issue.project.id, about]
    .filter((part) => part !== undefined)
    .join(":");
  const complete = { ...issue, key, record, candidates } as Issue;
  return { ...complete, allowed: ALLOWED[issue.kind].filter(isPossible) };

  function isPossible(resolution: Resolution): boolean {
    if (resolution === "link") return candidates.some(({ canLink }) => canLink);
    if (resolution === "create" && issue.kind === "ambiguous_match")
      return candidates.length === 0;
    if (resolution === "set-status")
      return issue.kind === "project_completed" && issue.proposal !== null;
    return true;
  }
}

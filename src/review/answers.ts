import type { Candidate, ProjectRef } from "../planning/plan.ts";
import type { OwnerPick } from "../sync/owner-pick.ts";
import type { Queue, QueuedIssue } from "../sync/queue.ts";
import type { Change, SyncIssue } from "../sync/result.ts";
import type { AskedChoice, OwnerChoice } from "../sync/settle.ts";
import { isSameId } from "../sync/values.ts";

export type Answer = { listed?: Change[] } & (
  | { kind: "link"; candidate: Candidate }
  | { kind: "link project"; project: ProjectRef }
  | { kind: "text"; text: string; from: "note" | "goal" | "owner" }
  | { kind: "ignore"; what: "project" | "record" }
  | {
      kind: "create" | "set status" | "keep" | "retry" | "none of them";
    }
);

export type Step = Answer | { kind: "search" | "type a text" | "skip" };

type Prepared = Queue["prepared"];

const NO_WORDS = { recordId: null, reason: null, question: null, text: null };

const RESOLUTIONS: Record<Answer["kind"], AskedChoice["resolution"]> = {
  link: "link",
  "link project": "link",
  text: "text",
  ignore: "ignore",
  create: "create",
  "set status": "set-status",
  keep: "keep",
  retry: "retry",
  "none of them": "none of them",
};

export function listSteps(
  issue: SyncIssue,
  prepared: Prepared,
  isBlocked: boolean,
): Step[] {
  return [
    ...(isBlocked ? [] : stepsFor(issue, prepared)),
    { kind: "skip" as const },
  ];
}

function stepsFor(issue: SyncIssue, prepared: Prepared): Step[] {
  const { allowed, candidates } = issue;
  const isAllowed = (one: (typeof allowed)[number]) =>
    (allowed as string[]).includes(one);
  const ignore: Step[] = isAllowed("ignore")
    ? [{ kind: "ignore", what: "project" }]
    : [];
  switch (issue.kind) {
    case "unmatched_project":
    case "ambiguous_match":
    case "uuid_conflict":
      return [
        ...candidates
          .filter(({ canLink }) => canLink && isAllowed("link"))
          .map((candidate) => ({ kind: "link" as const, candidate })),
        { kind: "search" },
        ...(isAllowed("create") ? [{ kind: "create" as const }] : []),
        ...ignore,
      ];
    case "project_completed":
      return [
        ...(isAllowed("set-status") ? [{ kind: "set status" as const }] : []),
        ...ignore,
      ];
    case "invalid_value":
      return [{ kind: "retry" }];
    case "notes_merged":
      return [
        { kind: "keep" },
        ...(isAllowed("text")
          ? ([
              { kind: "text", text: issue.note, from: "note" },
              { kind: "text", text: issue.goal, from: "goal" },
              { kind: "type a text" },
            ] as const)
          : []),
      ];
    case "write_failed":
      if (isAllowed("retry")) return [{ kind: "retry" }];
      return isLeftByCreation(issue, prepared)
        ? [{ kind: "ignore", what: "record" }]
        : [];
    case "unclear_creation":
      return [
        ...issue.projects.map((project) => ({
          kind: "link project" as const,
          project,
        })),
        { kind: "none of them" },
        { kind: "ignore", what: "record" },
      ];
  }
}

export function toRequest(
  { issue }: QueuedIssue,
  answer: Answer,
): { asked: AskedChoice } & Pick<OwnerChoice, "pick" | "ignoresRecord"> {
  const asked = { ...NO_WORDS, resolution: RESOLUTIONS[answer.kind] };
  const ignoresRecord = answer.kind === "ignore" && answer.what === "record";
  if (answer.kind === "text")
    return {
      asked: { ...asked, text: answer.text },
      pick: null,
      ignoresRecord,
    };
  if (answer.kind === "link project")
    return { asked, pick: { projectId: answer.project.id }, ignoresRecord };
  if (answer.kind !== "link") return { asked, pick: null, ignoresRecord };
  const recordId = answer.candidate.record.id;
  const wasOffered = issue.candidates.some(
    ({ record, canLink }) => canLink && isSameId(record.id, recordId),
  );
  const pick: OwnerPick | null = wasOffered ? null : { recordId };
  return { asked: { ...asked, recordId }, pick, ignoresRecord };
}

function isLeftByCreation(
  { key, record }: SyncIssue,
  { recovery }: Prepared,
): boolean {
  return record !== null && recovery.issues.some((one) => one.key === key);
}

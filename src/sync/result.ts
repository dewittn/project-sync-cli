import type { StoredChoice, ChoiceEnd } from "./choices.ts";
import type { Written } from "../nocodb/request-error.ts";
import type {
  Issue,
  PlanReport,
  ProjectRef,
  RecordId,
  RecordRef,
  RoundChange,
} from "../planning/plan.ts";

export type Values = Record<string, unknown>;

export type Change = {
  side: "nocodb" | "things";
  action: "create" | "update";
  projectId: string | null;
  recordId: RecordId | null;
  title: string;
  old: Values;
  new: Values;
  why: string;
  round?: RoundChange;
  isUnconfirmed?: true;
};

export type MergeIssue = Extract<Issue, { kind: "notes_merged" }>;

export type WriteFailedIssue = {
  kind: "write_failed";
  key: string;
  project: ProjectRef | null;
  record: RecordRef | null;
  why: string;
  written: Written;
  notTried: Change[];
  candidates: [];
  allowed: ("retry" | "defer")[];
};

export type UnclearCreationIssue = {
  kind: "unclear_creation";
  key: string;
  project: null;
  record: RecordRef;
  why: string;
  projects: ProjectRef[];
  candidates: [];
  allowed: ("link" | "ignore" | "defer")[];
};

export type SyncIssue = Issue | WriteFailedIssue | UnclearCreationIssue;
export type DeferredIssue = { issue: SyncIssue; question: string };

export type Counts = {
  unchanged: number;
  updated: number;
  linked: number;
  recordsCreated: number;
  projectsCreated: number;
  finished: number;
  failed: number;
  leftOut: number;
};

export type Names = Record<
  "linked" | "recordsCreated" | "projectsCreated" | "finished",
  string[]
>;

export type FinishedChoice = StoredChoice & { end: ChoiceEnd };
export type AlsoChanged = { projectId: string; items: string[] };

export type SyncResult = {
  runId: string | null;
  startedAt: string;
  finishedAt: string;
  isDryRun: boolean;
  finishedChoices: FinishedChoice[];
  onlyProject: string | null;
  syncsStatus: boolean;
  counts: Counts;
  names: Names;
  changes: Change[];
  leftOut: Change[];
  issues: SyncIssue[];
  deferred: DeferredIssue[];
  report: PlanReport;
  alsoChanged: AlsoChanged[];
  unknownDecisions: string[];
};

const COUNT_NAMES: [keyof Counts, string][] = [
  ["updated", "updated"],
  ["linked", "linked to a record"],
  ["recordsCreated", "added to NocoDB"],
  ["projectsCreated", "added to Things"],
  ["finished", "finished from an earlier sync"],
  ["failed", "failed"],
  ["leftOut", "that would change only in Things"],
  ["unchanged", "unchanged"],
];

export function describeCounts(counts: Counts): string {
  const shown = COUNT_NAMES.filter(([name]) => counts[name] > 0).map(
    ([name, label]) => `${counts[name]} ${label}`,
  );
  return shown.join(", ") || "none";
}

export function failedWriteIssue(
  about: Pick<
    WriteFailedIssue,
    "project" | "record" | "why" | "written" | "notTried"
  >,
): WriteFailedIssue {
  return {
    kind: "write_failed",
    key: failureKey(about),
    ...about,
    candidates: [],
    allowed: ["retry", "defer"],
  };
}

export function failureKey({
  project,
  record,
}: Pick<WriteFailedIssue, "project" | "record">): string {
  return `write_failed:${project ? project.id : `record-${record?.id}`}`;
}

export function unclearCreationIssue(
  record: RecordRef,
  projects: ProjectRef[],
): UnclearCreationIssue {
  const listed = projects.map(({ id, title }) => `"${title}" (${id})`);
  return {
    kind: "unclear_creation",
    key: `unclear_creation:${record.id}`,
    project: null,
    record,
    why: `An earlier sync asked Things to create a project for this record and got no clear answer. These projects were created since, and one of them may be it: ${listed.join(", ")}. If one of them is, even under another title, put its UUID in this record. Only if none of them is, ignore this record or those projects. Until then nothing is created for any of them.`,
    projects,
    candidates: [],
    allowed: ["link", "ignore", "defer"],
  };
}

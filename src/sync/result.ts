import type { Written } from "../nocodb/request-error.ts";
import type {
  Issue,
  PlanReport,
  ProjectRef,
  RecordId,
  RecordRef,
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
};

export type AlsoChanged = { projectId: string; items: string[] };

export type SyncResult = {
  runId: string | null;
  startedAt: string;
  finishedAt: string;
  isDryRun: boolean;
  onlyProject: string | null;
  syncsStatus: boolean;
  counts: Counts;
  changes: Change[];
  issues: SyncIssue[];
  deferred: DeferredIssue[];
  report: PlanReport;
  alsoChanged: AlsoChanged[];
  unknownDecisions: string[];
};

export function failedWriteIssue(
  about: Pick<
    WriteFailedIssue,
    "project" | "record" | "why" | "written" | "notTried"
  >,
): WriteFailedIssue {
  const { project, record } = about;
  const subject = project ? project.id : `record-${record?.id}`;
  return {
    kind: "write_failed",
    key: `write_failed:${subject}`,
    ...about,
    candidates: [],
    allowed: ["retry", "defer"],
  };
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

export type RecordId = string | number;

export type ProjectRef = { id: string; title: string };
export type RecordRef = { id: RecordId; title: string; status: string | null };

export type Property = "title" | "id" | "notes" | "area" | "status";

export type FieldChange = {
  field: string;
  property: Property;
  from: string | null;
  to: string;
  why: string;
};

export type Texts = { note: string; goal: string };

export type RoundChange = {
  of: string;
  state: "open" | "completed" | "canceled";
  endedAt: string | null;
  before: { projectId: string; status: string | null };
  status: string | null;
  isBack?: true;
  hasNewGoal?: true;
  mayRepeat?: true;
};

export type NoteChange = { from: string; to: string; why: string };

export type TagChange = {
  from: string[];
  to: string[];
  status: string | null;
  why: string;
};

export type Decision =
  "unchanged" | "update" | "link" | "create" | "issue" | "leave alone";

export type ProjectDecision = {
  project: ProjectRef;
  decision: Decision;
  record: RecordRef | null;
  why: string;
  recordChanges: FieldChange[];
  note: NoteChange | null;
  tags: TagChange | null;
  texts: Texts | null;
  round?: RoundChange;
};

export type NewThingsProject = {
  record: RecordRef;
  title: string;
  notes: string;
  area: string | null;
  list: "someday" | "anytime";
  statusTag: string | null;
  linkField: string;
  texts: Texts | null;
  why: string;
};

export type Resolution =
  | "link"
  | "create"
  | "set-status"
  | "keep"
  | "text"
  | "retry"
  | "ignore"
  | "defer";

export type ProjectState =
  "open" | "completed" | "canceled" | "repeating" | "trashed";

export type AnyProject = ProjectRef & { state: ProjectState };

export type Holder = { projectId: string; state: ProjectState | "missing" };

export type LinkOfRound = {
  status?: string;
  hasNewGoal?: true;
  needsOption?: string;
};

export type Candidate = {
  record: RecordRef;
  score: number;
  reason: string;
  holder: Holder | null;
  canLink: boolean;
  clears: RecordRef[];
  asRound?: LinkOfRound;
};

type IssueBase = {
  key: string;
  project: ProjectRef;
  record: RecordRef | null;
  why: string;
  candidates: Candidate[];
  allowed: Resolution[];
  isRound?: true;
};

export type Issue = IssueBase &
  (
    | { kind: "unmatched_project" | "uuid_conflict" }
    | { kind: "ambiguous_match"; otherProjects: ProjectRef[] }
    | {
        kind: "project_completed";
        completedOn: string;
        proposal: FieldChange | null;
        round?: RoundChange;
      }
    | { kind: "invalid_value"; property: Property; value: string }
    | { kind: "notes_merged"; note: string; goal: string; merged: string }
  );

export type IssueKind = Issue["kind"];

export type ClosedRecordEntry = {
  project: ProjectRef;
  record: RecordRef;
  why: string;
};

export type GoneProjectEntry = {
  projectId: string;
  projectTitle: string | null;
  state: "canceled" | "trashed" | "repeating" | "missing";
  record: RecordRef;
  why: string;
};

export type SimilarProject = AnyProject & {
  score: number;
  reason: string;
};

export type HeldBackEntry = {
  record: RecordRef;
  cause:
    "project in Things" | "records with the same title" | "limit" | "no title";
  why: string;
  projects: SimilarProject[];
  otherRecords: RecordRef[];
};

export type DifferentTextsEntry = {
  project: ProjectRef;
  record: RecordRef;
  why: string;
};

export type IgnoredEntry = {
  project: ProjectRef | null;
  record: RecordRef | null;
  why: string;
};

export type EarlierRoundEntry = {
  project: ProjectRef;
  record: RecordRef | null;
  why: string;
};

export type RoundToRemember = {
  projectId: string;
  of: string;
  recordId: RecordId | null;
  endedAt: string | null;
};

export type PlanReport = {
  closedRecords: ClosedRecordEntry[];
  goneProjects: GoneProjectEntry[];
  heldBack: HeldBackEntry[];
  differentTexts: DifferentTextsEntry[];
  ignored: IgnoredEntry[];
  earlierRounds?: EarlierRoundEntry[];
};

export type Plan = {
  projects: ProjectDecision[];
  newThingsProjects: NewThingsProject[];
  issues: Issue[];
  report: PlanReport;
  roundsToRemember?: RoundToRemember[];
};

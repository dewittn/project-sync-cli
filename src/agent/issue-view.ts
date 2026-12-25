import type {
  Candidate,
  Holder,
  RecordId,
  RecordRef,
} from "../planning/plan.ts";
import { isClosedStatus } from "../planning/status.ts";
import type { Chooser } from "../sync/choices.ts";
import type { SyncIssue } from "../sync/result.ts";
import type { Background } from "./background.ts";
import { offerCommands } from "./offered-commands.ts";
import { inQuotes, toOneLine, toPlainLines } from "./one-line.ts";

export type IssuePlace = { id: string; position: number; total: number };

export type ProjectView = { title: string; area?: string; note?: string };

export type RecordView = {
  id: RecordId;
  title: string;
  status: string | null;
  area?: string;
  goal?: string;
};

export type CandidateView = RecordView & {
  score: number;
  reason: string;
  cannotLink?: string;
  ifLinked?: string[];
};

export type IssueView = IssuePlace & {
  kind: SyncIssue["kind"];
  project?: ProjectView;
  why: string;
  otherProjects?: string[];
  possibleProjects?: string[];
  candidates?: CandidateView[];
  record?: RecordView;
  proposedStatus?: string;
  mergedText?: string;
  commands: string[];
};

const HOLDERS: Record<Holder["state"], string> = {
  open: "another project, which is open in Things",
  repeating: "another project, which repeats in Things",
  completed: "another project, which is completed in Things",
  canceled: "another project, which is canceled in Things",
  trashed: "another project, which is in the Trash in Things",
  missing: "another project, which is no longer in Things",
};

const SHOWN_BRIEFLY: SyncIssue["kind"][] = ["notes_merged", "invalid_value"];
const UNCLEAR_CREATION =
  "An earlier sync asked Things to create a project for this record and got no clear answer. One of the projects below may be it. Only the owner can settle this.";

export function viewIssue(
  issue: SyncIssue,
  place: IssuePlace,
  background: Background,
  by: Chooser = "agent",
): IssueView {
  const { kind, candidates, record } = issue;
  const why = kind === "unclear_creation" ? UNCLEAR_CREATION : issue.why;
  return {
    ...place,
    kind,
    ...viewProject(issue, background),
    why: toOneLine(why),
    ...(issue.kind === "ambiguous_match" && issue.otherProjects.length
      ? {
          otherProjects: issue.otherProjects.map(({ title }) =>
            toOneLine(title),
          ),
        }
      : {}),
    ...(issue.kind === "unclear_creation"
      ? {
          possibleProjects: issue.projects.map(({ title }) => toOneLine(title)),
        }
      : {}),
    ...(candidates.length
      ? {
          candidates: candidates.map((one) =>
            viewCandidate(one, issue, background),
          ),
        }
      : {}),
    ...(record ? { record: viewOwnRecord(record, issue, background) } : {}),
    ...(issue.kind === "project_completed" && issue.proposal
      ? { proposedStatus: toOneLine(issue.proposal.to) }
      : {}),
    ...(issue.kind === "notes_merged"
      ? { mergedText: toPlainLines(issue.merged) }
      : {}),
    commands: offerCommands(place.id, issue, by).map(({ text }) => text),
  };
}

function viewProject(
  { kind, project }: SyncIssue,
  background: Background,
): { project?: ProjectView } {
  if (!project) return {};
  const isUnknown =
    kind === "write_failed" && !background.hasProject(project.id);
  const { area, text } = isUnknown ? {} : background.ofProject(project.id);
  const view: ProjectView = {
    title: toOneLine(project.title),
    ...(area ? { area } : {}),
    ...(text && kind !== "notes_merged" ? { note: text } : {}),
  };
  return { project: view };
}

function viewOwnRecord(
  record: RecordRef,
  { kind }: SyncIssue,
  background: Background,
): RecordView {
  if (!SHOWN_BRIEFLY.includes(kind) && background.hasRecord(record.id))
    return viewRecord(record, background);
  return {
    id: record.id,
    title: toOneLine(record.title),
    status: viewStatus(record),
  };
}

function viewCandidate(
  candidate: Candidate,
  issue: SyncIssue,
  background: Background,
): CandidateView {
  const { record, score, reason, holder, canLink } = candidate;
  const view = { ...viewRecord(record, background), score, reason };
  if (!canLink)
    return {
      ...view,
      cannotLink: holder
        ? `it belongs to ${HOLDERS[holder.state]}`
        : "it is taken",
    };
  const effects = describeEffects(candidate, issue, background);
  return effects.length ? { ...view, ifLinked: effects } : view;
}

function describeEffects(
  chosen: Candidate,
  { project }: SyncIssue,
  background: Background,
): string[] {
  const { record, holder, clears } = chosen;
  const passedOver = project ? background.passedOver(chosen, project) : [];
  return [
    ...(holder ? [`takes the record from ${HOLDERS[holder.state]}`] : []),
    ...(isClosedStatus(record.status)
      ? ["changes only its UUID, because the record is closed"]
      : []),
    ...(clears.length
      ? [
          `clears the UUID from ${listRecords(clears)} and puts ${clears.length > 1 ? "them" : "it"} on the ignore list`,
        ]
      : []),
    ...(passedOver.length
      ? [`puts ${listRecords(passedOver)} on the ignore list`]
      : []),
  ];
}

function listRecords(records: RecordRef[]): string {
  return records
    .map(({ id, title }) => `${id} ${inQuotes(toOneLine(title))}`)
    .join(", ");
}

function viewRecord(record: RecordRef, background: Background): RecordView {
  const { area, text } = background.ofRecord(record.id);
  return {
    id: record.id,
    title: toOneLine(record.title),
    status: viewStatus(record),
    ...(area ? { area } : {}),
    ...(text ? { goal: text } : {}),
  };
}

function viewStatus({ status }: RecordRef): string | null {
  return status === null ? null : toOneLine(status);
}

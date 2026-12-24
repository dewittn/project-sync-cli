import type {
  Candidate,
  Holder,
  Issue,
  RecordId,
  RecordRef,
} from "../planning/plan.ts";
import { normalizeTitle } from "../planning/texts.ts";
import type { Background } from "./background.ts";
import { offerCommands } from "./offered-commands.ts";
import { inQuotes, toOneLine } from "./one-line.ts";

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
  kind: Issue["kind"];
  project: ProjectView;
  why: string;
  otherProjects?: string[];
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

export function viewIssue(
  issue: Issue,
  place: IssuePlace,
  background: Background,
): IssueView {
  const { kind, why, candidates, record } = issue;
  return {
    ...place,
    kind,
    project: viewProject(issue, background),
    why: toOneLine(why),
    ...(issue.kind === "ambiguous_match" && issue.otherProjects.length
      ? {
          otherProjects: issue.otherProjects.map(({ title }) =>
            toOneLine(title),
          ),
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
    ...(issue.kind === "notes_merged" ? { mergedText: issue.merged } : {}),
    commands: offerCommands(place.id, issue).map(({ text }) => text),
  };
}

function viewProject(
  { kind, project }: Issue,
  background: Background,
): ProjectView {
  const { area, text } = background.ofProject(project.id);
  return {
    title: toOneLine(project.title),
    ...(area ? { area } : {}),
    ...(text && kind !== "notes_merged" ? { note: text } : {}),
  };
}

function viewOwnRecord(
  record: RecordRef,
  { kind }: Issue,
  background: Background,
): RecordView {
  return kind === "project_completed"
    ? viewRecord(record, background)
    : {
        id: record.id,
        title: toOneLine(record.title),
        status: viewStatus(record),
      };
}

function viewCandidate(
  candidate: Candidate,
  issue: Issue,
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
  issue: Issue,
  background: Background,
): string[] {
  const { holder, clears } = chosen;
  const cleared = new Set(clears.map(({ id }) => id));
  const passedOver = findPassedOver(chosen, issue, background).filter(
    ({ id }) => !cleared.has(id),
  );
  return [
    ...(holder ? [`takes the record from ${HOLDERS[holder.state]}`] : []),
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

function findPassedOver(
  { record }: Candidate,
  { project }: Issue,
  background: Background,
): RecordRef[] {
  const hasTitle =
    normalizeTitle(record.title) === normalizeTitle(project.title);
  if (!hasTitle) return [];
  return background
    .freeRecordsWithTitle(project.title)
    .filter(({ id }) => id !== record.id);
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

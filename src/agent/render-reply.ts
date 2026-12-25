import { inQuotes, splitLines } from "./one-line.ts";
import type {
  CandidateView,
  IssueView,
  ProjectView,
  RecordView,
} from "./issue-view.ts";
import type { ReportView } from "./report-view.ts";

export type ReplyFormat = "markdown" | "json";
export type Reply = {
  trial?: string;
  message?: string;
  notes?: string[];
  rules?: string;
  reminder?: string;
  issue?: IssueView;
  report?: ReportView;
};

export function renderReply(reply: Reply, format: ReplyFormat): string {
  const { trial, message, notes = [], issue, report } = reply;
  const rules = reply.rules?.trim();
  const reminder = reply.reminder?.trim();
  if (format === "json")
    return JSON.stringify({
      trial,
      message,
      notes: notes.length ? notes : undefined,
      rules,
      reminder,
      issue,
      report,
    });
  return [
    trial,
    [message, ...notes.map((note) => `- ${note}`)].filter(Boolean).join("\n"),
    rules,
    reminder,
    issue && renderIssue(issue),
    report && renderReport(report),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function renderReport({ title, facts, sections, end }: ReportView) {
  return [
    [`# ${title}`, ...facts].join("\n"),
    ...sections.map(({ heading, items }) =>
      [
        `## ${heading}`,
        ...items.flatMap(({ text, details = [] }) => [
          `- ${text}`,
          ...details.map((detail) => `  - ${detail}`),
        ]),
      ].join("\n"),
    ),
    ...(end ? [end] : []),
  ].join("\n\n");
}

export function renderIssue(view: IssueView): string {
  const { id, position, total, kind, project, why, commands } = view;
  const { otherProjects, possibleProjects, candidates, record } = view;
  const { proposedStatus, mergedText } = view;
  return [
    `## Issue ${id} (${position} of ${total}): ${kind}`,
    ...(project ? describeProject(project) : []),
    ...(record
      ? [`Record: ${describeRecord(record)}`, ...describeGoal(record)]
      : []),
    why,
    ...(proposedStatus ? [`Proposed Status: ${inQuotes(proposedStatus)}`] : []),
    ...listProjects("Other open projects:", otherProjects),
    ...listProjects("Possible projects:", possibleProjects),
    ...(candidates
      ? ["Candidate records:", ...candidates.flatMap(describeCandidate)]
      : []),
    ...(mergedText === undefined ? [] : ["Merged text:", quote(mergedText)]),
    "",
    "## Run exactly one of these",
    ...commands,
  ].join("\n");
}

function describeProject({ title, area, note }: ProjectView): string[] {
  return [
    `Things project: ${title ? inQuotes(title) : "(no title)"}`,
    ...(area ? [`Area: ${plain(area)}`] : []),
    ...(note ? [`Note: ${inQuotes(note)}`] : []),
  ];
}

function listProjects(label: string, titles: string[] = []): string[] {
  if (!titles.length) return [];
  return [label, ...titles.map((title) => `- ${inQuotes(title)}`)];
}

function describeCandidate(candidate: CandidateView): string[] {
  const { score, reason, cannotLink, ifLinked } = candidate;
  const line = [
    `- ${describeRecord(candidate)}`,
    `score ${score}`,
    reason,
    ...(cannotLink ? [`can't be linked: ${cannotLink}`] : []),
    ...(ifLinked ? [`linking it ${ifLinked.join(", and ")}`] : []),
  ].join(" · ");
  return [line, ...describeGoal(candidate).map((goal) => `  ${goal}`)];
}

function describeRecord({ id, title, status, area }: RecordView): string {
  const start = `${id} ${inQuotes(title)} · ${status === null ? "no Status" : plain(status)}`;
  return area ? `${start} · area ${plain(area)}` : start;
}

function describeGoal({ goal }: RecordView): string[] {
  return goal ? [`Goal: ${inQuotes(goal)}`] : [];
}

function plain(text: string): string {
  return /[·"]/.test(text) ? inQuotes(text) : text;
}

function quote(text: string): string {
  return splitLines(text)
    .map((line) => `> ${line}`.trimEnd())
    .join("\n");
}

import { inQuotes, splitLines } from "./one-line.ts";
import type { CandidateView, IssueView, RecordView } from "./issue-view.ts";

export type ReplyFormat = "markdown" | "json";
export type Reply = { rules: string; issue?: IssueView };

export function renderReply(
  { rules, issue }: Reply,
  format: ReplyFormat,
): string {
  if (format === "json") return JSON.stringify({ rules: rules.trim(), issue });
  return [rules.trim(), ...(issue ? [renderIssue(issue)] : [])].join("\n\n");
}

export function renderIssue(view: IssueView): string {
  const { id, position, total, kind, project, why, commands } = view;
  const { otherProjects, candidates, record, proposedStatus, mergedText } =
    view;
  return [
    `## Issue ${id} (${position} of ${total}): ${kind}`,
    `Things project: ${project.title ? inQuotes(project.title) : "(no title)"}`,
    ...(project.area ? [`Area: ${plain(project.area)}`] : []),
    ...(project.note ? [`Note: ${inQuotes(project.note)}`] : []),
    ...(record
      ? [`Record: ${describeRecord(record)}`, ...describeGoal(record)]
      : []),
    why,
    ...(proposedStatus ? [`Proposed Status: ${inQuotes(proposedStatus)}`] : []),
    ...(otherProjects
      ? [
          "Other open projects:",
          ...otherProjects.map((title) => `- ${inQuotes(title)}`),
        ]
      : []),
    ...(candidates
      ? ["Candidate records:", ...candidates.flatMap(describeCandidate)]
      : []),
    ...(mergedText === undefined ? [] : ["Merged text:", quote(mergedText)]),
    "",
    "## Run exactly one of these",
    ...commands,
  ].join("\n");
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

import type { Chooser } from "../sync/choices.ts";
import type { Queue, QueuedIssue } from "../sync/queue.ts";
import {
  type Change,
  describeCounts,
  type FinishedChoice,
  type SyncResult,
} from "../sync/result.ts";
import type { RunRecords } from "../sync/run-records.ts";
import type { Refusal, Settled } from "../sync/settle.ts";
import { readBackground } from "./background.ts";
import {
  describeAlsoChanged,
  describeChoice,
  describeEarlier,
  describeEffects,
  describeOutcome,
  listLeftOut,
  nameSubject,
} from "./describe-choice.ts";
import { describeNews, describeRounds } from "./describe-rounds.ts";
import { type IssueView, viewIssue } from "./issue-view.ts";
import { inQuotes, toOneLine } from "./one-line.ts";
import reminder from "./reminder.md" with { type: "text" };
import type { Reply } from "./render-reply.ts";
import { buildReport } from "./report-view.ts";
import rules from "./rules.md" with { type: "text" };

const NOTHING_CHANGED = "Nothing was changed.";
const NOTHING_MORE = "This command itself changed nothing.";

export function replyToSync(
  {
    counts,
    changes,
    leftOut,
    alsoChanged,
    finishedChoices,
    unknownDecisions,
  }: SyncResult,
  queue: Queue,
  records: RunRecords,
): Reply {
  const { open } = queue;
  const notes = [
    `Projects: ${describeCounts(counts)}`,
    ...finishedChoices.flatMap((one) => [
      describeEarlier(one),
      ...describeEffects(one),
      ...roundsOf(one, records),
    ]),
    ...describeRounds(changes),
    ...describeAlsoChanged(alsoChanged),
    ...listLeftOut(leftOut),
    ...listUnknown(unknownDecisions),
  ];
  if (!open.length)
    return {
      message: "The sync is clean. There are no open issues for you.",
      notes,
      report: buildReport(records),
    };
  return {
    message: `The sync is finished. Open issues: ${open.length}`,
    notes,
    rules,
    issue: viewQueued(open[0]!, queue, "agent"),
  };
}

export function replyToDryRun(
  { counts, changes, leftOut, issues, deferred, unknownDecisions }: SyncResult,
  records: RunRecords,
): Reply {
  const unfinished = records.choices.open().length;
  return {
    message:
      "This was a dry run. Nothing was changed, and there is nothing to settle.",
    notes: [
      `Projects: ${describeCounts(counts)}`,
      ...(unfinished
        ? [
            `Choices that an earlier command left unfinished: ${unfinished}. A sync finishes them first.`,
          ]
        : []),
      ...describeRounds(changes),
      ...changes.map(describeChange),
      ...listLeftOut(leftOut),
      ...issues.map(
        (issue) =>
          `Would ask: ${issue.kind} about ${nameSubject(issue)}. ${toOneLine(issue.why)}`,
      ),
      ...(deferred.length ? [`Waiting for the owner: ${deferred.length}`] : []),
      ...listUnknown(unknownDecisions),
    ],
  };
}

function roundsOf(stored: FinishedChoice, { journal }: RunRecords): string[] {
  return describeNews(
    journal.changesFor(stored).filter(({ written }) => written !== "no"),
  );
}

function describeChange({ side, action, title, ...change }: Change): string {
  const place = side === "nocodb" ? "NocoDB" : "Things";
  const about = inQuotes(toOneLine(title));
  if (action === "create") return `Would create in ${place}: ${about}`;
  const fields = Object.keys(change.new).map(toOneLine).join(", ");
  return `Would change in ${place}: ${about}, ${fields}`;
}

function listUnknown(unknown: string[]): string[] {
  if (!unknown.length) return [];
  return [
    `In the decisions file, but not found: ${toOneLine(unknown.join(", "))}`,
  ];
}

export function replyToChoice(
  { queue, finished, chosen, refusal, shown, added }: Settled,
  records: RunRecords,
  isAgent: boolean,
): Reply {
  const others = finished.filter(({ id }) => id !== chosen?.id);
  const outcome = refusal
    ? `${others.length ? NOTHING_MORE : NOTHING_CHANGED} ${describeRefusal(refusal)}`
    : describeOutcome(chosen!);
  const reply: Reply = {
    message: [...others.map((one) => describeEarlier(one)), outcome].join(" "),
    notes: [
      ...others.flatMap((one) => [
        ...describeEffects(one),
        ...roundsOf(one, records),
      ]),
      ...(chosen
        ? [...describeEffects(chosen), ...roundsOf(chosen, records)]
        : []),
      ...(added.length
        ? [
            `The queue has grown by ${added.length}: ${added.map(({ id, issue }) => `${id} ${issue.kind} about ${nameSubject(issue)}`).join(", ")}.`,
          ]
        : []),
    ],
  };
  if (shown) {
    const issue = viewQueued(shown, queue, isAgent ? "agent" : "person");
    return { ...reply, ...(isAgent ? { reminder } : {}), issue };
  }
  return {
    ...reply,
    message: `${reply.message} No open issue is left.`,
    report: buildReport(records),
  };
}

function viewQueued(
  { id, issue, question }: QueuedIssue,
  queue: Queue,
  by: Chooser,
): IssueView {
  const listed = question === null ? queue.open : queue.deferred;
  const place = listed.findIndex((one) => one.id === id);
  return viewIssue(
    issue,
    {
      id,
      position: place + 1,
      total: listed.length,
    },
    readBackground(queue.prepared.input),
    by,
  );
}

function describeRefusal(refusal: Refusal): string {
  if (refusal.kind === "not allowed") return refusal.why;
  if (refusal.kind === "changed")
    return refusal.isNew
      ? "This issue had not been shown yet. This is the issue."
      : `The issue has changed since it was shown: ${refusal.facts.map(nameFact).join(", ")}. This is the issue as it is now.`;
  const { issueId, wasGiven, isDeferred, earlier } = refusal;
  if (issueId === null) return "No issue was named.";
  const id = inQuotes(toOneLine(issueId).slice(0, 20));
  if (!earlier && isDeferred)
    return `The issue ${id} waits for the owner, who has deferred it in the decisions file.`;
  if (!earlier && wasGiven)
    return `The issue ${id} is no longer open, because what it was about has changed. The next sync looks at it again.`;
  if (!earlier) return `There is no open issue ${id}.`;
  return `The issue ${id} is closed. The earlier choice: ${describeChoice(earlier)}`;
}

function nameFact(name: string): string {
  return name === "issue" ? "what can be chosen" : name;
}

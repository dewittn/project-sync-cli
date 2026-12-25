import type { HeldBackEntry, PlanReport } from "../planning/plan.ts";
import type { EndedChoice } from "../sync/choices.ts";
import {
  type DeferredIssue,
  describeCounts,
  type SyncIssue,
} from "../sync/result.ts";
import type {
  LastRun,
  Listing,
  RunRecords,
  Session,
} from "../sync/run-records.ts";
import {
  describeAlsoChanged,
  describeChoice,
  describeEffects,
  nameRecord,
  nameSubject,
} from "./describe-choice.ts";
import { LEFT_OUT } from "../trial.ts";
import {
  describeEarlierRound,
  describeNews,
  EARLIER_ROUNDS,
  ROUNDS,
} from "./describe-rounds.ts";
import { describeLeftOut } from "./left-out.ts";
import { inQuotes, toOneLine } from "./one-line.ts";

export type ReportItem = { text: string; details?: string[] };
export type ReportSection = { heading: string; items: ReportItem[] };
export type ReportView = {
  title: string;
  facts: string[];
  sections: ReportSection[];
  end?: string;
};

const TITLE = "prjsync report";
const SETTLED = "It was written since, or what it was about has changed.";
const REVIEW = "Run `prjsync review` to settle what waits for you.";

export function buildReport(records: RunRecords): ReportView {
  const facts = records.latestSession();
  if (!facts)
    return { title: TITLE, facts: ["No sync has run yet."], sections: [] };
  const idOf = (issue: SyncIssue) => records.ids.idOf(issue.key);
  const unfinished = new Set(
    facts.choices
      .filter(({ end }) => !end)
      .map(({ choice }) => choice.issue.key),
  );
  const { waiting, open, merged, failed } = sortIssues(facts.last, unfinished);
  const wasDone = ({ end }: EndedChoice) => end?.outcome === "done";
  const decided = facts.choices.filter(wasDone);
  const notCarriedOut = facts.choices.filter((one) => !wasDone(one));
  const sections: ReportSection[] = [
    { heading: "Decided", items: decided.flatMap(decidedItem) },
    {
      heading: "Chosen, but not carried out",
      items: notCarriedOut.flatMap(decidedItem),
    },
    { heading: "Waiting for you", items: waiting.map(toWaitingItem) },
    { heading: "Open, and nobody decided", items: open.map(toItem) },
    {
      heading: "Merged notes that nobody has reviewed",
      items: merged.map(toItem),
    },
    {
      heading: "Could not be written",
      items: [...failed.map(toItem), ...facts.notWritten.map(toFailure)],
    },
    {
      heading: "Failed earlier, and no longer open",
      items: facts.settledFailures.map((issue) => {
        const { text, details = [] } = toFailure(issue);
        return { text, details: [...details, SETTLED] };
      }),
    },
    { heading: "Commands that stopped", items: stoppedItems(facts) },
    { heading: "Created in NocoDB", items: createdItems(facts, "nocodb") },
    { heading: "Created in Things", items: createdItems(facts, "things") },
    { heading: ROUNDS, items: describeNews(facts.rounds).map(asItem) },
    {
      heading: LEFT_OUT,
      items: facts.leftOut.map(describeLeftOut).map(asItem),
    },
    ...describePlanReport(findReport(facts)),
    {
      heading: "Also changed by Things",
      items: describeAlsoChanged(facts.alsoChanged).map(asItem),
    },
    {
      heading: "In the decisions file, but not found",
      items: facts.last.unknownDecisions.map((one) => asItem(toOneLine(one))),
    },
  ];
  const isAnythingLeft = [waiting, open, merged, failed].some(
    (one) => one.length,
  );
  return {
    title: TITLE,
    facts: [
      ...describeRun(facts.last),
      ...facts.earlier.toReversed().map(describeEarlierSync),
    ],
    sections: sections.filter(({ items }) => items.length),
    ...(isAnythingLeft ? { end: REVIEW } : {}),
  };

  function toItem(issue: SyncIssue): ReportItem {
    const { kind, why, record, project } = issue;
    const about = project && record ? `, record ${nameRecord(record)}` : "";
    return {
      text: `${idOf(issue) ?? "-"} ${kind}: ${nameSubject(issue)}${about}`,
      details: [toOneLine(why)],
    };
  }

  function toWaitingItem({ issue, question }: DeferredIssue): ReportItem {
    const { text, details = [] } = toItem(issue);
    return {
      text,
      details: [...details, `Question: ${inQuotes(toOneLine(question))}`],
    };
  }
}

function sortIssues(listing: Listing, unfinished: ReadonlySet<string>) {
  const issues = listing.issues.filter(({ key }) => !unfinished.has(key));
  const deferred = listing.deferred.filter(
    ({ issue }) => !unfinished.has(issue.key),
  );
  const isMerged = ({ kind }: SyncIssue) => kind === "notes_merged";
  const isFailed = ({ kind }: SyncIssue) => kind === "write_failed";
  return {
    waiting: deferred,
    merged: issues.filter(isMerged),
    failed: issues.filter(isFailed),
    open: issues.filter((issue) => !isMerged(issue) && !isFailed(issue)),
  };
}

function describeRun(last: LastRun): string[] {
  const { startedAt, finishedAt, stoppedBecause, counts } = last;
  const limits = [
    ...(last.onlyProject === null
      ? []
      : [`It covered only the project ${last.onlyProject}.`]),
    ...(last.syncsStatus ? [] : ["It left the status tags in Things alone."]),
  ];
  const start = `Latest sync: ${toMinute(startedAt)}`;
  if (stoppedBecause !== null)
    return [start, `It stopped: ${toOneLine(stoppedBecause)}`, ...limits];
  if (finishedAt === null || !counts)
    return [
      start,
      "It did not finish. The next sync finishes what it began.",
      ...limits,
    ];
  return [start, `Projects: ${describeCounts(counts)}`, ...limits];
}

function describeEarlierSync(sync: LastRun): string {
  const { startedAt, stoppedBecause, counts } = sync;
  const start = `Earlier in this session: ${toMinute(startedAt)}`;
  if (stoppedBecause !== null)
    return `${start}, it stopped: ${toOneLine(stoppedBecause)}`;
  return counts
    ? `${start}, projects: ${describeCounts(counts)}`
    : `${start}, it did not finish.`;
}

function decidedItem({ end, ...stored }: EndedChoice): ReportItem[] {
  const { choice, time } = stored;
  const { reason, by, before, record, resolution } = choice;
  const old = resolution === "link" ? before.record : null;
  const said = reason === null ? [] : [`Reason: ${inQuotes(reason)}`];
  const chosen = `Chosen by the ${by}, ${toMinute(time)}`;
  if (!end)
    return [
      {
        text: `${choice.issueId}: ${resolution} for ${nameSubject(choice)} was begun and is not finished. The next command finishes it.`,
        details: [...said, chosen],
      },
    ];
  if (resolution === "defer" && end.outcome === "done") return [];
  const finished = { ...stored, end };
  return [
    {
      text: `${choice.issueId}: ${describeChoice(finished)}`,
      details: [
        ...said,
        ...(old
          ? [`Before, record ${record!.id} held: ${describeValues(old)}`]
          : []),
        ...describeEffects(finished),
        chosen,
      ],
    },
  ];
}

function toFailure(issue: SyncIssue): ReportItem {
  return {
    text: `write_failed: ${nameSubject(issue)}`,
    details: [toOneLine(issue.why)],
  };
}

function findReport({ last, earlier }: Session): PlanReport | null {
  return [...earlier, last].findLast(({ report }) => report)?.report ?? null;
}

function stoppedItems({ stoppedChoices }: Session): ReportItem[] {
  return stoppedChoices.map((reason) => asItem(toOneLine(reason)));
}

function createdItems(
  { created }: Session,
  side: "nocodb" | "things",
): ReportItem[] {
  return created
    .filter((one) => one.side === side)
    .map(({ id, title }) =>
      asItem(
        side === "nocodb"
          ? `record ${id} ${inQuotes(toOneLine(title))}`
          : inQuotes(toOneLine(title)),
      ),
    );
}

function describePlanReport(report: PlanReport | null): ReportSection[] {
  if (!report) return [];
  const { closedRecords, goneProjects, differentTexts, heldBack } = report;
  const { earlierRounds = [] } = report;
  return [
    {
      heading: "Records held back, so not created in Things",
      items: describeHeldBack(heldBack),
    },
    {
      heading: "Open in Things, but the record is closed",
      items: closedRecords.map(({ project, record }) =>
        asItem(
          `${inQuotes(toOneLine(project.title))}: record ${record.id} is ${inQuotes(toOneLine(record.status ?? ""))}`,
        ),
      ),
    },
    {
      heading: "Active records whose project is not open",
      items: goneProjects
        .filter(({ state }) => state !== "repeating")
        .map(({ record, why }) =>
          asItem(`record ${nameRecord(record)}: ${why}`),
        ),
    },
    {
      heading: EARLIER_ROUNDS,
      items: earlierRounds.map(describeEarlierRound).map(asItem),
    },
    {
      heading: "Notes and Goals left with different words",
      items: differentTexts.map(({ project, record }) =>
        asItem(`${inQuotes(toOneLine(project.title))}, record ${record.id}`),
      ),
    },
  ];
}

function describeHeldBack(heldBack: HeldBackEntry[]): ReportItem[] {
  const overLimit = heldBack.filter(({ cause }) => cause === "limit");
  const others = heldBack.filter(({ cause }) => cause !== "limit");
  return [
    ...others.map(({ record, why }) =>
      asItem(`record ${nameRecord(record)}: ${toOneLine(why)}`),
    ),
    ...(overLimit.length
      ? [
          {
            text: toOneLine(overLimit[0]!.why),
            details: overLimit.map(
              ({ record }) => `record ${nameRecord(record)}`,
            ),
          },
        ]
      : []),
  ];
}

function describeValues(values: Record<string, unknown>): string {
  return Object.entries(values)
    .map(([field, value]) => {
      const text = typeof value === "string" ? toOneLine(value) : "";
      return `${toOneLine(field)} ${text ? inQuotes(text) : "empty"}`;
    })
    .join(", ");
}

function asItem(text: string): ReportItem {
  return { text };
}

function toMinute(time: string): string {
  return `${time.slice(0, 16).replace("T", " ")} UTC`;
}

import {
  type Change,
  type DeferredIssue,
  describeCounts,
  type Names,
  type SyncIssue,
  type SyncResult,
} from "../sync/result.ts";
import type { GoneProjectEntry, PlanReport } from "../planning/plan.ts";
import { describeAttention, describeWaiting } from "../review/wording.ts";
import { pairOf } from "../sync/merges.ts";
import type { LastRun } from "../sync/run-records.ts";
import { isMerge } from "../sync/tasks.ts";
import {
  describeEarlierRound,
  describeNews,
  describeRounds,
  EARLIER_ROUNDS,
  ROUNDS,
} from "../agent/describe-rounds.ts";
import { describeLeftOut } from "../agent/left-out.ts";
import { LEFT_OUT } from "../trial.ts";

type Waiting = Pick<SyncResult, "issues" | "deferred">;

const MAX_SHOWN = 100;
const NAMES_ELSEWHERE = "--verbose names them";
const NAMED: [keyof Names, string][] = [
  ["linked", "Linked to a record"],
  ["recordsCreated", "Added to NocoDB"],
  ["projectsCreated", "Added to Things"],
  ["finished", "Finished from an earlier sync"],
];

export function renderDryRun(result: SyncResult, isVerbose = false): string {
  const { counts, changes, leftOut, issues, deferred, report } = result;
  return [
    `Dry run, nothing was changed. Projects: ${describeCounts(counts)}`,
    ...renderAttention(report, isVerbose),
    ...renderUnknown(result),
    ...renderRounds(describeRounds(changes)),
    ...renderChanges(changes),
    ...renderLeftOut(leftOut),
    ...renderIssues(issues, deferred),
  ].join("\n");
}

export function renderSync(
  result: SyncResult,
  waiting: Waiting,
  isVerbose = false,
): string {
  const { counts, names, changes, leftOut, report } = result;
  return [
    `Sync finished. Projects: ${describeCounts(counts)}`,
    ...renderNames(names),
    ...renderRounds(describeRounds(changes)),
    ...renderLeftOut(leftOut),
    ...renderUnknown(result),
    ...renderAlsoChanged(result, isVerbose),
    ...(isVerbose
      ? renderAttention(report, true)
      : [...renderHeldBack(report), ...describeAttention(report)]),
    ...renderWaiting(waiting, isVerbose),
  ].join("\n");
}

function renderWaiting(
  { issues, deferred }: Waiting,
  isVerbose: boolean,
): string[] {
  const [first, second] = describeWaiting(issues.length, deferred.length);
  if (!isVerbose) return second ? [first!, second] : [first!];
  return [
    first!,
    ...issues.flatMap(renderIssue),
    ...(second ? [second] : []),
    ...deferred.flatMap(renderDeferred),
  ];
}

function renderNames(names: Names): string[] {
  return NAMED.flatMap(([key, label]) =>
    names[key].length
      ? [`${label}:`, ...names[key].map((title) => `  ${oneLine(title)}`)]
      : [],
  );
}

function renderRounds(rounds: string[]): string[] {
  if (!rounds.length) return [];
  return [
    `${ROUNDS}: ${rounds.length}`,
    ...rounds.map((text) => `  ${oneLine(text)}`),
  ];
}

function renderLeftOut(leftOut: Change[]): string[] {
  if (!leftOut.length) return [];
  return [
    `${LEFT_OUT}: ${leftOut.length}`,
    ...leftOut.map((change) => `  ${oneLine(describeLeftOut(change))}`),
  ];
}

function renderUnknown({ unknownDecisions }: SyncResult): string[] {
  if (!unknownDecisions.length) return [];
  return [
    `In the decisions file, but not found: ${oneLine(unknownDecisions.join(", "))}`,
  ];
}

function renderAlsoChanged(
  { alsoChanged }: SyncResult,
  isNamed: boolean,
): string[] {
  if (!alsoChanged.length) return [];
  if (!isNamed)
    return [
      `Projects with which Things changed other items: ${alsoChanged.length} (${NAMES_ELSEWHERE})`,
    ];
  return alsoChanged.map(
    ({ projectId, items }) =>
      `Things changed other items together with ${projectId}: ${oneLine(items.join(", "))}`,
  );
}

function renderAttention(
  {
    closedRecords,
    goneProjects,
    differentTexts,
    heldBack,
    earlierRounds = [],
  }: PlanReport,
  isVerbose: boolean,
): string[] {
  return [
    ...renderList(
      "Open projects whose record is closed",
      closedRecords.map(({ project, record }) => [
        project.title,
        `record ${record.id} is ${record.status}`,
      ]),
    ),
    ...renderList(
      "Active records whose project is not open",
      goneProjects.filter(({ state }) => state !== "repeating").map(toGoneItem),
    ),
    ...(isVerbose
      ? renderList(
          "Repeating projects with an active record",
          goneProjects
            .filter(({ state }) => state === "repeating")
            .map(toGoneItem),
        )
      : []),
    ...(earlierRounds.length
      ? [
          `${EARLIER_ROUNDS}: ${earlierRounds.length}`,
          ...earlierRounds.map(
            (one) => `  ${oneLine(describeEarlierRound(one))}`,
          ),
        ]
      : []),
    ...renderList(
      "Notes and Goals left with different words",
      differentTexts.map(({ project, record, why }) => [
        project.title,
        `record ${record.id}. ${why}`,
      ]),
    ),
    ...renderList(
      "Records without a project that were not added to Things",
      heldBack.map(({ record, why }) => [
        record.title,
        `record ${record.id}. ${why}`,
      ]),
      isVerbose,
    ),
    ...renderLimit(heldBack),
  ];
}

function renderHeldBack({ heldBack }: PlanReport): string[] {
  if (!heldBack.length) return [];
  return [
    `Records not added to Things: ${heldBack.length} (${NAMES_ELSEWHERE})`,
    ...renderLimit(heldBack),
  ];
}

function renderLimit(heldBack: PlanReport["heldBack"]): string[] {
  const held = heldBack.find(({ cause }) => cause === "limit");
  if (!held) return [];
  return [
    `  ${held.why} If they are all right, raise "maxNewThingsProjects" in config.json.`,
  ];
}

function toGoneItem({
  projectTitle,
  record,
  why,
}: GoneProjectEntry): [string, string] {
  return [projectTitle ?? record.title, `record ${record.id}. ${why}`];
}

function renderList(
  label: string,
  items: [string, string][],
  isNamed = true,
): string[] {
  if (!items.length) return [];
  const named = items.map(
    ([title, about]) => `  ${oneLine(title)}: ${oneLine(about)}`,
  );
  return [`${label}: ${items.length}`, ...(isNamed ? named : [])];
}

export function renderLastRun(last: LastRun | undefined): string[] {
  if (!last) return ["Last sync:       never"];
  const { startedAt, finishedAt, stoppedBecause, counts } = last;
  const rounds = renderRounds(describeNews(last.rounds));
  const lines = [`Last sync:       ${startedAt}${renderScope(last)}`];
  if (stoppedBecause !== null)
    return [
      ...lines,
      `It stopped:      ${oneLine(stoppedBecause)}`,
      ...rounds,
      ...renderFailures(last.failures),
    ];
  if (finishedAt === null || !counts)
    return [
      ...lines,
      "It has not finished. It is still in progress, or it was killed and the next sync finishes it.",
      ...rounds,
    ];
  return [
    ...lines,
    `Projects:        ${describeCounts(counts)}`,
    ...rounds,
    ...renderIssues(last.issues, last.deferred),
  ];
}

function renderScope({ onlyProject, syncsStatus }: LastRun): string {
  const limits = [
    ...(onlyProject === null ? [] : [`only ${onlyProject}`]),
    ...(syncsStatus ? [] : ["without the status sync"]),
  ];
  return limits.length ? ` (${limits.join(", ")})` : "";
}

function renderChanges(changes: Change[]): string[] {
  const byProject = Map.groupBy(changes, ({ projectId, recordId }) =>
    recordId === null ? projectId! : `record ${recordId}`,
  );
  return [
    `Changes: ${changes.length}`,
    ...[...byProject.values()].flatMap((group) => [
      `  ${oneLine(group[0]!.title)}`,
      ...group.flatMap(renderChange),
    ]),
  ];
}

function renderChange({ side, action, old, new: next }: Change): string[] {
  const place = side === "nocodb" ? "NocoDB" : "Things";
  if (action === "create")
    return [
      `    ${place}: create ${side === "nocodb" ? "a record" : "a project"}`,
      ...Object.entries(next).map(
        ([name, value]) => `      ${oneLine(name)}: ${show(value)}`,
      ),
    ];
  return Object.entries(next).map(
    ([name, value]) =>
      `    ${place}: ${oneLine(name)}: ${show(old[name])} → ${show(value)}`,
  );
}

export function renderFailures(failures: SyncIssue[]): string[] {
  if (!failures.length) return [];
  return [
    `Failed before it stopped: ${failures.length}`,
    ...failures.flatMap(renderIssue),
  ];
}

function renderIssues(
  issues: SyncIssue[],
  deferred: DeferredIssue[],
): string[] {
  return [
    `Open issues: ${issues.length}`,
    ...issues.flatMap(renderIssue),
    ...(deferred.length ? [`Deferred issues: ${deferred.length}`] : []),
    ...deferred.flatMap(renderDeferred),
  ];
}

function renderDeferred({ issue, question }: DeferredIssue): string[] {
  return [...renderIssue(issue), `    Question: ${oneLine(question)}`];
}

function renderIssue(issue: SyncIssue): string[] {
  const { key, project, record, why } = issue;
  const title = project?.title ?? record?.title ?? "";
  const isOnlyPlanned = isMerge(issue) && key === pairOf(issue);
  return [
    `  ${oneLine(title)}: ${oneLine(why)}`,
    ...(isOnlyPlanned ? [] : [`    Key: ${oneLine(key)}`]),
  ];
}

function show(value: unknown): string {
  const text = oneLine(JSON.stringify(value ?? null));
  return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text;
}

function oneLine(text: string): string {
  return text.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
}

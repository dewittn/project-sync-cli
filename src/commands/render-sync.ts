import type {
  Change,
  Counts,
  DeferredIssue,
  SyncIssue,
  SyncResult,
} from "../sync/result.ts";
import type { GoneProjectEntry, PlanReport } from "../planning/plan.ts";
import { pairOf } from "../sync/merges.ts";
import type { LastRun } from "../sync/run-records.ts";
import { isMerge } from "../sync/tasks.ts";

const COUNT_NAMES: [keyof Counts, string][] = [
  ["updated", "updated"],
  ["linked", "linked to a record"],
  ["recordsCreated", "added to NocoDB"],
  ["projectsCreated", "added to Things"],
  ["finished", "finished from an earlier sync"],
  ["failed", "failed"],
  ["unchanged", "unchanged"],
];
const MAX_SHOWN = 100;

export function renderSync(result: SyncResult, isVerbose = false): string {
  const { isDryRun, counts, changes, issues, deferred } = result;
  const { alsoChanged, report, unknownDecisions } = result;
  const lines = [
    `${isDryRun ? "Dry run, nothing was changed" : "Sync finished"}. Projects: ${renderCounts(counts)}`,
  ];
  lines.push(...renderAttention(report, isVerbose));
  if (unknownDecisions.length)
    lines.push(
      `In the decisions file, but not found: ${oneLine(unknownDecisions.join(", "))}`,
    );
  for (const { projectId, items } of alsoChanged)
    lines.push(
      `Things changed other items together with ${projectId}: ${oneLine(items.join(", "))}`,
    );
  if (isDryRun) lines.push(...renderChanges(changes));
  return [...lines, ...renderIssues(issues, deferred)].join("\n");
}

function renderAttention(
  { closedRecords, goneProjects, differentTexts, heldBack }: PlanReport,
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
  const lines = [`Last sync:       ${startedAt}${renderScope(last)}`];
  if (stoppedBecause !== null)
    return [
      ...lines,
      `It stopped:      ${oneLine(stoppedBecause)}`,
      ...renderFailures(last.issues),
    ];
  if (finishedAt === null || !counts)
    return [
      ...lines,
      "It has not finished. It is still in progress, or it was killed and the next sync finishes it.",
    ];
  return [
    ...lines,
    `Projects:        ${renderCounts(counts)}`,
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

function renderCounts(counts: Counts): string {
  const shown = COUNT_NAMES.filter(([name]) => counts[name] > 0).map(
    ([name, label]) => `${counts[name]} ${label}`,
  );
  return shown.join(", ") || "none";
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
    ...deferred.flatMap(({ issue, question }) => [
      ...renderIssue(issue),
      `    Question: ${oneLine(question)}`,
    ]),
  ];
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

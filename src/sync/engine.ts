import { Failure } from "../failure.ts";
import type { PlanReport } from "../planning/plan.ts";
import { finishOpenChoices } from "./finish-choice.ts";
import {
  concerns,
  existsIn,
  findUnknown,
  listIssues,
  splitDeferred,
} from "./issue-list.ts";
import {
  carryOutAll,
  describeAll,
  prepare,
  readBothSides,
  type SyncParts,
} from "./pass.ts";
import type { SyncResult } from "./result.ts";
import type { Run, RunScope } from "./run-records.ts";
import type { Snapshot } from "./tasks.ts";

export function planSync(
  parts: SyncParts,
  scope: RunScope,
): Promise<SyncResult> {
  return sync(parts, scope);
}

export async function runSync(
  parts: SyncParts,
  scope: RunScope,
  run: Run,
): Promise<SyncResult> {
  const { parts: current, finished } = await finishOpenChoices(
    parts,
    run,
    scope.onlyProject,
  );
  const synced = await sync(current, scope, run);
  const result = { ...synced, finishedChoices: finished };
  await run.finish(result);
  return result;
}

async function sync(
  parts: SyncParts,
  scope: RunScope,
  run?: Run,
): Promise<SyncResult> {
  const { clock = () => new Date() } = parts;
  const startedAt = clock().toISOString();
  const snapshot = await readBothSides(parts);
  checkOnlyProject(snapshot, scope);
  const prepared = await prepare(parts, snapshot, scope);
  const carried = run
    ? await carryOutAll(parts, snapshot, prepared, run)
    : describeAll(prepared.tasks);
  const { plan, recovery } = prepared;
  const { failures, ...rest } = carried;
  const exists = existsIn(snapshot, parts.table);
  const listed = listIssues(
    parts,
    prepared,
    exists,
    [...plan.issues, ...recovery.issues, ...failures],
    !run,
  );
  const recordOfProject = plan.projects.find(
    ({ project }) => project.id === scope.onlyProject,
  )?.record;
  const shown = listed.filter((issue) =>
    concerns(issue, scope, recordOfProject?.id),
  );
  return {
    runId: run?.id ?? null,
    startedAt,
    finishedAt: clock().toISOString(),
    isDryRun: !run,
    finishedChoices: [],
    ...scope,
    ...rest,
    ...splitDeferred(shown, parts.decisions),
    report: narrowReport(plan.report, scope),
    unknownDecisions: findUnknown(
      parts,
      exists,
      listed,
      !run || scope.onlyProject !== null,
    ),
  };
}

function checkOnlyProject(
  { things }: Snapshot,
  { onlyProject }: RunScope,
): void {
  if (onlyProject === null) return;
  const { open, closed, setAside } = things;
  if ([...open, ...closed, ...setAside].some(({ id }) => id === onlyProject))
    return;
  throw new Failure(
    "Things has no project with the UUID given with --uuid, so nothing was changed.",
  );
}

function narrowReport(
  report: PlanReport,
  { onlyProject }: RunScope,
): PlanReport {
  if (onlyProject === null) return report;
  const { closedRecords, goneProjects, differentTexts, ignored } = report;
  const earlierRounds = report.earlierRounds?.filter(
    ({ project }) => project.id === onlyProject,
  );
  return {
    closedRecords: closedRecords.filter(
      ({ project }) => project.id === onlyProject,
    ),
    goneProjects: goneProjects.filter(
      ({ projectId }) => projectId === onlyProject,
    ),
    heldBack: [],
    differentTexts: differentTexts.filter(
      ({ project }) => project.id === onlyProject,
    ),
    ignored: ignored.filter(({ project }) => project?.id === onlyProject),
    ...(earlierRounds?.length ? { earlierRounds } : {}),
  };
}

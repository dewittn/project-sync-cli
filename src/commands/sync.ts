import { describeError, Failure } from "../failure.ts";
import { Interruption } from "../home/interruption.ts";
import type { Lock } from "../home/lock.ts";
import type { Session } from "../session.ts";
import { filled, type Settings } from "../settings/settings.ts";
import { type Decisions, parseDecisions } from "../sync/decisions.ts";
import {
  planSync,
  reading,
  runSync,
  StoppedError,
  type SyncParts,
} from "../sync/engine.ts";
import type { ChangeCount } from "../sync/journal.ts";
import type { SyncResult } from "../sync/result.ts";
import { RunRecords, type RunScope } from "../sync/run-records.ts";
import type { Command, OptionValues } from "./command.ts";
import { renderFailures, renderSync } from "./render-sync.ts";

const LOCK_FILE = "sync.lock";
const HELP = `Usage: prjsync sync [options]

Brings the projects in Things and the records in NocoDB together, without
asking anything. Prints a summary and the issues that are left for you.
With --verbose it also names the records that were not added to Things, and
repeating projects with an active record.

  --dry-run          Show what a sync would do, and change nothing
  --uuid <uuid>      Sync only the project with this UUID
  --no-status-sync   Leave the status tags in Things as they are

What to ignore or defer goes in the decisions file. See \`prjsync config\`.

Always sync a table from the same Mac. What was synced last is remembered there
only, so a second Mac can overwrite an edit or make a project twice.`;

const NOTHING_CHANGED = /nothing was changed/i;

class StoppedSync extends Failure {
  override name = "StoppedSync";
  readonly #details: Record<string, unknown>;

  constructor(error: unknown, changes: ChangeCount) {
    const { message, details } = describeError(error);
    super(withProgress(message, changes));
    this.#details = { ...details, changes };
  }

  override get details(): Record<string, unknown> {
    return this.#details;
  }
}

type Work = (parts: SyncParts) => Promise<SyncResult>;
type Prepared = {
  session: Session;
  settings: Settings;
  decisions: Decisions;
  decisionsText: string;
};

export const syncCommand: Command = {
  summary: "Sync the projects in Things with the table in NocoDB",
  help: HELP,
  options: {
    "dry-run": { type: "boolean" },
    uuid: { type: "string" },
    "no-status-sync": { type: "boolean" },
  },
  async run(session, values) {
    const settings = await session.loadSettings();
    const scope = readScope(values, settings);
    const { file, text } = await session.readDecisions(settings);
    const decisions = parseDecisions(text, file);
    const prepared = { session, settings, decisions, decisionsText: text };
    const result = values["dry-run"]
      ? await planOnly(prepared, scope)
      : await runLocked(prepared, scope);
    session.report.result(renderSync(result, values.verbose === true));
    for (const { projectId, items } of result.alsoChanged)
      await session.report.logWarning(
        `Things changed other items together with the project ${projectId}: ${items.join(", ")}.`,
      );
  },
};

function readScope(
  { uuid, "no-status-sync": leavesStatus }: OptionValues,
  { nocodbToken }: Settings,
): RunScope {
  const onlyProject = filled("--uuid", uuid as string | undefined) ?? null;
  if (onlyProject !== null && nocodbToken?.hasPieceIn(onlyProject, 8))
    throw new Failure("--uuid holds the NocoDB token, or a part of it.");
  return { onlyProject, syncsStatus: !leavesStatus };
}

async function planOnly(
  prepared: Prepared,
  scope: RunScope,
): Promise<SyncResult> {
  const records = await openRecords(prepared);
  return withBothSides(prepared, records, (parts) => planSync(parts, scope));
}

async function runLocked(
  prepared: Prepared,
  scope: RunScope,
): Promise<SyncResult> {
  const { report } = prepared.session;
  const lock = await takeLock(prepared.session);
  const interruption = Interruption.watch(() =>
    report.notice("Stopping after the project in progress."),
  );
  const stopIfAsked = () => {
    if (interruption.isAsked) throw new Failure("The sync was stopped.");
  };
  try {
    const records = await openRecords(prepared);
    const run = await records.startRun(scope);
    try {
      return await withBothSides(prepared, records, (parts) =>
        runSync({ ...parts, stopIfAsked }, scope, run),
      );
    } catch (error) {
      const { cause, failures } =
        error instanceof StoppedError ? error : { cause: error, failures: [] };
      const stopped = new StoppedSync(cause, run.countChanges());
      if (failures.length) report.notice(renderFailures(failures).join("\n"));
      await run.stop(stopped.message, failures).catch(() => {});
      throw stopped;
    }
  } finally {
    interruption.release();
    await lock.release();
  }
}

async function takeLock({ home }: Session): Promise<Lock> {
  const lock = await home.lock(LOCK_FILE);
  if (!lock) {
    const holder = (await home.read(LOCK_FILE))?.trim() || "just now";
    throw new Failure(
      `Another sync is in progress, started ${holder}. This one changed nothing.`,
    );
  }
  await lock.describe(
    `${new Date().toISOString()} by process ${process.pid}\n`,
  );
  return lock;
}

function openRecords({ session, settings }: Prepared): Promise<RunRecords> {
  return RunRecords.open(session.home, settings.tableId ?? "");
}

async function withBothSides(
  { session, settings, decisions, decisionsText }: Prepared,
  records: RunRecords,
  work: Work,
): Promise<SyncResult> {
  const { fieldMappings, similarityThreshold, maxNewThingsProjects } = settings;
  const table = await reading("NocoDB", () => session.openTable(settings));
  if (table.holdsToken(decisionsText))
    throw new Failure(
      "The decisions file holds the NocoDB token, so nothing was changed. Remove it there.",
    );
  const things = await reading("Things", () => session.openThings());
  try {
    return await work({
      things,
      table,
      records,
      decisions,
      fieldMappings,
      limits: { similarityThreshold, maxNewThingsProjects },
    });
  } finally {
    await things.close();
  }
}

function withProgress(message: string, { made, unclear }: ChangeCount): string {
  if (made + unclear === 0)
    return NOTHING_CHANGED.test(message)
      ? message
      : `${message} Nothing was changed.`;
  if (made === 0)
    return `${message} ${unclear} ${unclear === 1 ? "change" : "changes"} may have been made before that, and the next sync finishes the rest.`;
  const sure = made === 1 ? "1 change was made" : `${made} changes were made`;
  const doubt = unclear ? `, ${unclear} more may have been made` : "";
  return `${message} ${sure} before that${doubt}, and the next sync finishes the rest.`;
}

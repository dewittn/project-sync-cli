import {
  describeEarlier,
  describeOutcome,
  describeUnfinished,
} from "../agent/describe-choice.ts";
import { describeError, Failure } from "../failure.ts";
import type { DecisionsFolder } from "../home/decisions-folder.ts";
import { Interruption } from "../home/interruption.ts";
import type { Lock } from "../home/lock.ts";
import type { Session } from "../session.ts";
import type { Settings } from "../settings/settings.ts";
import type { Chooser } from "../sync/choices.ts";
import { type Decisions, parseDecisions } from "../sync/decisions.ts";
import { editDecisions } from "../sync/decisions-edit.ts";
import type { ChangeCount } from "../sync/journal.ts";
import {
  type DoneBefore,
  reading,
  StoppedError,
  type SyncParts,
} from "../sync/pass.ts";
import type { FailedWrite } from "../sync/record-writer.ts";
import { type Run, RunRecords } from "../sync/run-records.ts";
import { renderFailures } from "./render-sync.ts";

const LOCK_FILE = "sync.lock";
const NOTHING_CHANGED = /nothing was changed/i;
const PIECE_LENGTH = 8;
const HIDDEN_TITLE =
  "(a title with a part of the NocoDB token, which is not shown)";
const HIDDEN_MESSAGE =
  "A write failed. Its description holds a part of the NocoDB token, so it is not shown.";
const NOTHING_BEFORE: DoneBefore = { failures: [], alsoChanged: [] };

type LockedRun<T> = {
  start: (records: RunRecords) => Promise<Run>;
  work: (parts: SyncParts, run: Run, tools: LockedTools) => Promise<T>;
  mustEditDecisions?: boolean;
  isInReview?: boolean;
};
export type LockedTools = {
  readDecisions: () => Promise<Decisions>;
  isStopAsked: () => boolean;
};

export class BusyError extends Failure {
  override name = "BusyError";
}

class StoppedRun extends Failure {
  override name = "StoppedRun";
  readonly #details: Record<string, unknown>;

  constructor(error: unknown, run: Run, reader: Chooser) {
    const { message, details } = describeError(error);
    const changes = run.countChanges();
    super(describeStop(message, run, reader));
    this.#details = { ...details, changes };
  }

  override get details(): Record<string, unknown> {
    return this.#details;
  }
}

export async function runLocked<T>(
  session: Session,
  settings: Settings,
  { start, work, mustEditDecisions = false, isInReview = false }: LockedRun<T>,
): Promise<T> {
  const { report, mode } = session;
  const lock = await takeLock(session);
  const interruption = isInReview
    ? undefined
    : Interruption.watch(() =>
        report.notice("Stopping after the project in progress."),
      );
  const stopIfAsked = () => {
    if (interruption?.isAsked) throw new Failure("The sync was stopped.");
  };
  try {
    const { folder, file, text } = await session.readDecisions(settings);
    const decisions = parseDecisions(text, file);
    if (mustEditDecisions) await folder.checkWritable();
    const records = await openRecords(session, settings);
    const run = await start(records);
    try {
      return await withBothSides(
        session,
        settings,
        { records, decisions, decisionsText: text },
        (parts) =>
          work(
            {
              ...parts,
              stopIfAsked,
              editDecisions: editorOf(folder),
              logFailure: (failure) => {
                const { message, details } = withoutSecret(
                  failure,
                  isSecretFor(settings),
                );
                return report.logError(message, details);
              },
            },
            run,
            {
              readDecisions: async () => {
                const now = await session.readDecisions(settings);
                return parseDecisions(now.text, file);
              },
              isStopAsked: () => interruption?.isAsked ?? false,
            },
          ),
      );
    } catch (error) {
      const isStopped = error instanceof StoppedError;
      const stopped = new StoppedRun(
        isStopped ? error.cause : error,
        run,
        isInReview ? "person" : "agent",
      );
      const before = isStopped ? error.before : NOTHING_BEFORE;
      const { failures } = before;
      if (failures.length && !mode.isAgent && !isInReview)
        report.notice(renderFailures(failures).join("\n"));
      if (!run.isFinished)
        await run.stop(stopped.message, before).catch(() => {});
      throw stopped;
    }
  } finally {
    interruption?.release();
    await lock.release();
  }
}

function editorOf(folder: DecisionsFolder): SyncParts["editDecisions"] {
  return async (lines) => {
    const text = await folder.edit((old) =>
      editDecisions(old, lines, folder.file),
    );
    return parseDecisions(text, folder.file);
  };
}

async function takeLock({ home }: Session): Promise<Lock> {
  const lock = await home.lock(LOCK_FILE);
  if (!lock) {
    const holder = (await home.read(LOCK_FILE))?.trim() || "just now";
    throw new BusyError(
      `Another sync is in progress, started ${holder}. This one changed nothing.`,
    );
  }
  await lock.describe(
    `${new Date().toISOString()} by process ${process.pid}\n`,
  );
  return lock;
}

export function openRecords(
  { home }: Session,
  { tableId }: Settings,
): Promise<RunRecords> {
  return RunRecords.open(home, tableId ?? "");
}

export async function withBothSides<T>(
  session: Session,
  settings: Settings,
  {
    records,
    decisions,
    decisionsText,
  }: Pick<SyncParts, "records" | "decisions"> & { decisionsText: string },
  work: (parts: SyncParts) => Promise<T>,
): Promise<T> {
  const { fieldMappings, similarityThreshold, maxNewThingsProjects } = settings;
  const table = await reading("NocoDB", () => session.openTable(settings));
  const holdsPiece =
    session.mode.isAgent && isSecretFor(settings)(decisionsText);
  if (table.holdsToken(decisionsText) || holdsPiece)
    throw new Failure(
      `The decisions file holds the NocoDB token${holdsPiece ? ", or a part of it" : ""}, so nothing was changed. Remove it there.`,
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
      ...(session.mode.isAgent ? { isSecret: isSecretFor(settings) } : {}),
    });
  } finally {
    await things.close();
  }
}

export function isSecretFor({
  nocodbToken,
}: Settings): (text: string) => boolean {
  return (text) => nocodbToken?.hasPieceIn(text, PIECE_LENGTH) ?? false;
}

function withoutSecret(
  { message, details }: FailedWrite,
  isSecret: (text: string) => boolean,
): FailedWrite {
  const { title } = details;
  const isHidden = typeof title === "string" && isSecret(title);
  const known = isHidden ? { ...details, title: HIDDEN_TITLE } : details;
  const said = isHidden
    ? message.replaceAll(`"${title}"`, () => HIDDEN_TITLE)
    : message;
  return { message: isSecret(said) ? HIDDEN_MESSAGE : said, details: known };
}

function describeStop(message: string, run: Run, reader: Chooser): string {
  const { choices, journal } = run.records;
  const all = choices.all();
  const ended = all.flatMap(({ end, ...stored }) =>
    end?.runId === run.id ? [{ ...stored, end }] : [],
  );
  const known = [
    ...ended.map((one) =>
      one.runId === run.id
        ? describeOutcome(one, reader)
        : describeEarlier(one, reader),
    ),
    ...all
      .filter(({ end }) => !end)
      .map((one) =>
        describeUnfinished(one, journal.countChangesFor(one), reader),
      ),
  ];
  const changes = run.countChanges();
  const isAnyMade = changes.made + changes.unclear > 0;
  const cause = isAnyMade || known.length ? withoutClaim(message) : message;
  if (known.length) return [cause, ...known].join(" ");
  return withProgress(cause, changes, run.isFinished);
}

export function withoutClaim(message: string): string {
  return message.replace(/,? so nothing was changed\b/i, "");
}

function withProgress(
  message: string,
  { made, unclear }: ChangeCount,
  isFinished: boolean,
): string {
  const rest = isFinished ? "" : ", and the next sync finishes the rest";
  if (made + unclear === 0)
    return NOTHING_CHANGED.test(message)
      ? message
      : `${message} Nothing was changed.`;
  if (made === 0)
    return `${message} ${unclear} ${unclear === 1 ? "change" : "changes"} may have been made before that${rest}.`;
  const sure = made === 1 ? "1 change was made" : `${made} changes were made`;
  const doubt = unclear ? `, ${unclear} more may have been made` : "";
  return `${message} ${sure} before that${doubt}${rest}.`;
}

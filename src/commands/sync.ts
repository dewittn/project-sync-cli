import { describeChoice, describeEffects } from "../agent/describe-choice.ts";
import { answerSync, syncAndList } from "../agent/answer.ts";
import { replyToDryRun } from "../agent/replies.ts";
import { describeError, Failure } from "../failure.ts";
import { withoutRequest } from "../nocodb/request-error.ts";
import { Terminal } from "../prompts/terminal.ts";
import { NOW_OR_LATER, WORDS } from "../review/wording.ts";
import type { Session } from "../session.ts";
import { filled, type Settings } from "../settings/settings.ts";
import { parseDecisions } from "../sync/decisions.ts";
import { planSync } from "../sync/engine.ts";
import type { SyncResult } from "../sync/result.ts";
import type { Listing, RunScope } from "../sync/run-records.ts";
import type { Command, OptionValues } from "./command.ts";
import {
  isSecretFor,
  type LockedTools,
  runLocked,
  withBothSides,
  withoutClaim,
} from "./locked-run.ts";
import { describeTrial, TRIAL_TABLE } from "../trial.ts";
import { renderDryRun, renderSync } from "./render-sync.ts";
import { review, withTerminal } from "./review.ts";
import { sendOutcome, sendReply } from "./send-reply.ts";

const HELP = `Usage: prjsync sync [options]

Brings the projects in Things and the records in NocoDB together, without
asking anything. Prints a summary with the names of the projects that were
linked or added, and of those that need a look: still open although the record
is closed, gone although the record is active, or with a note and a Goal that
differ. When something is left for you, it asks at the end whether to go through
it now. In a script nothing is asked. See \`prjsync review\`.

With --verbose it also names the records that were not added to Things, and what
is left for you, with its key.

  --dry-run          Show what a sync would do, and change nothing
  --uuid <uuid>      Sync only the project with this UUID
  --no-status-sync   Leave the status tags in Things as they are

What to ignore or defer goes in the decisions file. See \`prjsync config\`.

With --agent the reply holds the rules and the first open issue, with the
commands that can settle it.

While the trial is on, a sync writes only to the table "${TRIAL_TABLE}", changes
nothing in Things, and lists what it would have changed there. See
\`prjsync config\`.

Always sync a table from the same Mac. What was synced last is remembered there
only, so a second Mac can overwrite an edit or make a project twice.`;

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
    const isVerbose = values.verbose === true;
    const trial = describeTrial(settings);
    if (trial && !session.mode.isAgent) session.report.result(trial);
    if (values["dry-run"]) return planOnly(session, settings, scope, isVerbose);
    if (session.mode.isAgent) return syncForAgent(session, settings, scope);
    const isAnythingOpen = await syncForPerson(
      session,
      settings,
      scope,
      isVerbose,
    );
    if (isAnythingOpen) await offerReview(session, settings);
  },
};

type Synced = { result: SyncResult; listing: Listing; unread?: unknown };
type Tools = Pick<LockedTools, "isStopAsked">;

async function syncForAgent(
  session: Session,
  settings: Settings,
  scope: RunScope,
): Promise<void> {
  const result = await runLocked(session, settings, {
    start: (records) => records.startRun(scope),
    work: (parts, run, tools) =>
      answerSync(parts, scope, run, {
        ...tools,
        show: (reply) => sendOutcome(session, settings, reply),
      }),
  });
  await logAlsoChanged(session, result);
}

async function syncForPerson(
  session: Session,
  settings: Settings,
  scope: RunScope,
  isVerbose: boolean,
): Promise<boolean> {
  const synced = await runLocked<Synced & Tools>(session, settings, {
    start: (records) => records.startRun(scope),
    work: async (parts, run, { isStopAsked, ...tools }) => ({
      isStopAsked,
      ...(await syncAndList<Synced>(parts, scope, run, {
        ...tools,
        by: "person",
        present: (done, queue) =>
          Promise.resolve({ result: done, listing: queue.listing }),
        presentUnread: (done, error) => ({
          result: done,
          listing: done,
          unread: error,
        }),
      })),
    }),
  });
  const { result, listing, unread, isStopAsked } = synced;
  await session.report.outcome(
    [...renderFinished(result), renderSync(result, listing, isVerbose)].join(
      "\n",
    ),
    isSecretFor(settings),
  );
  await logAlsoChanged(session, result);
  if (unread !== undefined) {
    const { message, details } = describeError(unread);
    await session.report.warn(
      `${WORDS.listNotRead} ${withoutRequest(withoutClaim(message))}`,
      details,
    );
    session.report.result(WORDS.runReview);
    return false;
  }
  const isAnythingOpen = listing.issues.length + listing.deferred.length > 0;
  if (!isAnythingOpen || !isStopAsked()) return isAnythingOpen;
  session.report.result(WORDS.runReview);
  return false;
}

async function offerReview(
  session: Session,
  settings: Settings,
): Promise<void> {
  if (!Terminal.isThere()) return session.report.result(WORDS.runReview);
  await withTerminal(settings, async (screen) => {
    const picked = await screen.pick(`\n${WORDS.reviewNow}`, NOW_OR_LATER, 0);
    if (picked === 0) await review(session, settings, screen);
    else screen.say(WORDS.runReview);
  });
}

async function logAlsoChanged(
  { report }: Session,
  { alsoChanged }: SyncResult,
): Promise<void> {
  for (const { projectId, items } of alsoChanged)
    await report.logWarning(
      `Things changed other items together with the project ${projectId}: ${items.join(", ")}.`,
    );
}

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
  session: Session,
  settings: Settings,
  scope: RunScope,
  isVerbose: boolean,
): Promise<void> {
  const { file, text } = await session.readDecisions(settings);
  const decisions = parseDecisions(text, file);
  const records = await session.openRecords(settings);
  const result = await withBothSides(
    session,
    settings,
    { records, decisions, decisionsText: text },
    (parts) => planSync(parts, scope),
  );
  if (session.mode.isAgent)
    return sendReply(session, settings, replyToDryRun(result, records));
  session.report.result(renderDryRun(result, isVerbose));
}

function renderFinished({ finishedChoices }: SyncResult): string[] {
  return finishedChoices.flatMap((one) => [
    `Finished from an earlier command: ${describeChoice(one, "person")}`,
    ...describeEffects(one, "person"),
  ]);
}

import { describeChoice, describeEffects } from "../agent/describe-choice.ts";
import { answerSync } from "../agent/answer.ts";
import { replyToDryRun } from "../agent/replies.ts";
import { Failure } from "../failure.ts";
import type { Session } from "../session.ts";
import { filled, type Settings } from "../settings/settings.ts";
import { parseDecisions } from "../sync/decisions.ts";
import { planSync, runSync } from "../sync/engine.ts";
import type { SyncResult } from "../sync/result.ts";
import type { RunScope } from "../sync/run-records.ts";
import type { Command, OptionValues } from "./command.ts";
import { openRecords, runLocked, withBothSides } from "./locked-run.ts";
import { renderSync } from "./render-sync.ts";
import { sendReply } from "./send-reply.ts";

const HELP = `Usage: prjsync sync [options]

Brings the projects in Things and the records in NocoDB together, without
asking anything. Prints a summary and the issues that are left for you.
With --verbose it also names the records that were not added to Things, and
repeating projects with an active record.

  --dry-run          Show what a sync would do, and change nothing
  --uuid <uuid>      Sync only the project with this UUID
  --no-status-sync   Leave the status tags in Things as they are

What to ignore or defer goes in the decisions file. See \`prjsync config\`.

With --agent the reply holds the rules and the first open issue, with the
commands that can settle it.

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
    const result = values["dry-run"]
      ? await planOnly(session, settings, scope)
      : await runLocked(session, settings, {
          start: (records) => records.startRun(scope),
          work: (parts, run, tools) =>
            session.mode.isAgent
              ? answerSync(parts, scope, run, {
                  ...tools,
                  show: (reply) => sendReply(session, settings, reply),
                })
              : runSync(parts, scope, run),
        });
    if (!session.mode.isAgent)
      session.report.result(
        [renderSync(result, isVerbose), ...renderFinished(result)].join("\n"),
      );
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
  session: Session,
  settings: Settings,
  scope: RunScope,
): Promise<SyncResult> {
  const { file, text } = await session.readDecisions(settings);
  const decisions = parseDecisions(text, file);
  const records = await openRecords(session, settings);
  const result = await withBothSides(
    session,
    settings,
    { records, decisions, decisionsText: text },
    (parts) => planSync(parts, scope),
  );
  if (session.mode.isAgent)
    sendReply(session, settings, replyToDryRun(result, records));
  return result;
}

function renderFinished({ finishedChoices }: SyncResult): string[] {
  return finishedChoices.flatMap((one) => [
    `Finished from an earlier command: ${describeChoice(one)}`,
    ...describeEffects(one),
  ]);
}

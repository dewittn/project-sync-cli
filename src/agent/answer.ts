import { describeError, Failure } from "../failure.ts";
import type { Chooser } from "../sync/choices.ts";
import type { Decisions } from "../sync/decisions.ts";
import { runSync } from "../sync/engine.ts";
import type { SyncParts } from "../sync/pass.ts";
import { readQueue } from "../sync/queue.ts";
import type { SyncResult } from "../sync/result.ts";
import type { Run, RunRecords, RunScope } from "../sync/run-records.ts";
import { settleIssue } from "../sync/settle.ts";
import { checkChoice, type GivenOptions, isRepeated } from "./check-choice.ts";
import type { Reply } from "./render-reply.ts";
import { replyToChoice, replyToSync } from "./replies.ts";

type Show = (reply: Reply) => void;

type GivenChoice = GivenOptions & {
  issueId: string | undefined;
  by: Chooser;
  isSecret: (text: string) => boolean;
};

export async function answerSync(
  parts: SyncParts,
  scope: RunScope,
  run: Run,
  {
    readDecisions,
    show,
  }: { readDecisions: () => Promise<Decisions>; show: Show },
): Promise<SyncResult> {
  const result = await runSync(parts, scope, run);
  const { records } = parts;
  try {
    const decisions = await readDecisions();
    const listing = await records.startChoice(scope);
    const queue = await readQueue(
      { ...parts, decisions },
      "agent",
      listing.stamp,
    );
    await listing.finishChoice(queue.listing, queue.prepared.plan.report);
    show(replyToSync(result, queue, records));
    const [first] = queue.open;
    if (first) await records.ids.markShown(first.id, first.facts, run.stamp);
  } catch (error) {
    const { message } = describeError(error);
    throw new Failure(
      `The sync is finished, but its reply could not be made. ${message.replace(/,? so nothing was changed\b/i, "")}`,
    );
  }
  return result;
}

export function startAnswer(records: RunRecords): Promise<Run> {
  return records.startChoice({
    onlyProject: null,
    syncsStatus: syncsStatus(records),
  });
}

export async function answerChoice(
  parts: SyncParts,
  run: Run,
  { issueId, by, isSecret, ...given }: GivenChoice,
  show: Show,
): Promise<void> {
  const { records } = parts;
  const settled = await settleIssue({ ...parts, isSecret }, run, {
    issueId: issueId && !isSecret(issueId) ? issueId : null,
    by,
    syncsStatus: syncsStatus(records),
    check: checkChoice(given, isSecret),
    isRepeated: (choice) => isRepeated(given, choice),
  });
  const { listing, prepared } = settled.queue;
  await run.finishChoice(listing, prepared.plan.report);
  show(replyToChoice(settled, records, by === "agent"));
  const { shown } = settled;
  if (shown) await records.ids.markShown(shown.id, shown.facts, run.stamp);
}

function syncsStatus(records: RunRecords): boolean {
  return records.lastRun()?.syncsStatus ?? true;
}

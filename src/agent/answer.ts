import { describeError, Failure } from "../failure.ts";
import type { Chooser } from "../sync/choices.ts";
import type { Decisions } from "../sync/decisions.ts";
import { runSync } from "../sync/engine.ts";
import type { SyncParts } from "../sync/pass.ts";
import { type Queue, readQueue } from "../sync/queue.ts";
import type { SyncResult } from "../sync/result.ts";
import type { Run, RunRecords, RunScope } from "../sync/run-records.ts";
import { settleIssue } from "../sync/settle.ts";
import { checkChoice, type GivenOptions, isRepeated } from "./check-choice.ts";
import type { Reply } from "./render-reply.ts";
import { replyToChoice, replyToSync } from "./replies.ts";

type Show = (reply: Reply) => Promise<boolean>;

type GivenChoice = GivenOptions & {
  issueId: string | undefined;
  by: Chooser;
  isSecret: (text: string) => boolean;
};

type Listing<T> = {
  by: Chooser;
  readDecisions: () => Promise<Decisions>;
  present: (result: SyncResult, queue: Queue) => Promise<T>;
  presentUnread?: (result: SyncResult, error: unknown) => T;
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
  const { records } = parts;
  return syncAndList(parts, scope, run, {
    by: "agent",
    readDecisions,
    present: async (result, queue) => {
      const isShown = await show(replyToSync(result, queue, records));
      const [first] = queue.open;
      if (first && isShown)
        await records.ids.markShown(first.id, first.facts, run.stamp);
      return result;
    },
  });
}

export async function syncAndList<T>(
  parts: SyncParts,
  scope: RunScope,
  run: Run,
  { by, readDecisions, present, presentUnread }: Listing<T>,
): Promise<T> {
  const result = await runSync(parts, scope, run);
  try {
    const decisions = await readDecisions();
    const listing = await parts.records.startChoice(scope);
    const queue = await readQueue({ ...parts, decisions }, by, listing.stamp);
    await listing.finishChoice(queue.listing, queue.prepared.plan.report);
    return await present(result, queue);
  } catch (error) {
    if (presentUnread) return presentUnread(result, error);
    const { message } = describeError(error);
    throw new Failure(
      `The sync is finished, but its reply could not be made. ${message.replace(/,? so nothing was changed\b/i, "")}`,
    );
  }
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
  const isShown = await show(replyToChoice(settled, records, by === "agent"));
  const { shown } = settled;
  if (shown && isShown)
    await records.ids.markShown(shown.id, shown.facts, run.stamp);
}

export function syncsStatus(records: RunRecords): boolean {
  return records.lastRun()?.syncsStatus ?? true;
}

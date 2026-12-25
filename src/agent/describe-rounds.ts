import type { EarlierRoundEntry, RoundChange } from "../planning/plan.ts";
import type { Change } from "../sync/result.ts";
import type { RoundNews } from "../sync/round-memory.ts";
import { inQuotes, toOneLine } from "./one-line.ts";

export const ROUNDS = "Rounds of repeating projects";
export const EARLIER_ROUNDS =
  "Open rounds without a record, because a later round has it";

const MAY_REPEAT =
  "Nothing on this Mac shows whether an earlier sync did this already, so check it if you had moved the card since.";
const NOT_CONFIRMED =
  "NocoDB never confirmed this, so it is not known whether it was done.";

export function describeRounds(changes: Change[]): string[] {
  return changes.flatMap(({ action, round, isUnconfirmed, ...change }) => {
    if (!round || action !== "update") return [];
    const text = describeRound(change, round);
    return [isUnconfirmed ? `${text} ${NOT_CONFIRMED}` : text];
  });
}

export function describeNews(news: RoundNews[]): string[] {
  return describeRounds(
    news.map(({ change, written }) =>
      written === "maybe" ? { ...change, isUnconfirmed: true } : change,
    ),
  );
}

export function describeEarlierRound({
  project,
  record,
}: EarlierRoundEntry): string {
  const title = inQuotes(toOneLine(project.title) || "(no title)");
  return record
    ? `${title}: record ${record.id} goes with a later round`
    : `${title}: a later round was made`;
}

function describeRound(
  { title, recordId }: Pick<Change, "title" | "recordId">,
  round: RoundChange,
): string {
  const { before, status, hasNewGoal, mayRepeat } = round;
  const about = inQuotes(toOneLine(title) || "(no title)");
  const record = `record ${recordId}`;
  const [old, now] = [before.status, status].map(nameStatus);
  return [
    `${describeEvent(round)} ${about}:`,
    old === now
      ? `${record} goes with it, and its Status stays ${now}.`
      : `${record} goes from ${old} to ${now}.`,
    ...(hasNewGoal ? ["Its Goal is the note of this round."] : []),
    ...(mayRepeat ? [MAY_REPEAT] : []),
  ].join(" ");
}

function describeEvent({ state, isBack }: RoundChange): string {
  if (isBack)
    return "The latest round was deleted, so back to the one before of";
  if (state === "open") return "New round of";
  return state === "completed" ? "Completed round of" : "Canceled round of";
}

function nameStatus(status: string | null): string {
  return status === null ? "no Status" : inQuotes(toOneLine(status));
}

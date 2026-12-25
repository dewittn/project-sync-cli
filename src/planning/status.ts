import type { NewThingsProject, TagChange } from "./plan.ts";
import { compareText } from "./order.ts";
import { normalizeTitle } from "./texts.ts";

export const NEW_RECORD_STATUS = "Potential Projects";
const ANYTIME_STATUSES = ["1) Boulders", "2) Stones", "3) Pebbles"];
const ENDED_STATUS = /^(completed|cancell?ed)\b/;
const CLOSED_STATUS = /^(completed|cancell?ed|on hold)\b/;

export function isClosedStatus(status: string | null): boolean {
  return status !== null && CLOSED_STATUS.test(normalizeTitle(status));
}

export function isEndedStatus(status: string | null): boolean {
  return status !== null && ENDED_STATUS.test(normalizeTitle(status));
}

export function completedStatus(closedOn: string): string {
  return `Completed: ${closedOn.slice(0, 4)}`;
}

export function listFor(status: string | null): NewThingsProject["list"] {
  return ANYTIME_STATUSES.includes(status ?? "") ? "anytime" : "someday";
}

export function planTags(
  tags: string[],
  status: string | null,
  options: string[],
): TagChange | null {
  if (status !== null && !options.includes(status)) return null;
  const statusTags = new Set(options.map(normalizeTitle));
  const wanted = status === null ? null : normalizeTitle(status);
  const isRight = (tag: string) => normalizeTitle(tag) === wanted;
  const kept = tags.filter(
    (tag) => isRight(tag) || !statusTags.has(normalizeTitle(tag)),
  );
  const isMissing = status !== null && !tags.some(isRight);
  if (kept.length === tags.length && !isMissing) return null;
  return {
    from: tags.toSorted(compareText),
    to: (isMissing ? [...kept, status] : kept).toSorted(compareText),
    status,
    why:
      status === null
        ? "The record has no Status, so the project carries no status tag."
        : `The record's Status is "${status}".`,
  };
}

import type { ProjectRef } from "../planning/plan.ts";
import { compareIds } from "../planning/order.ts";
import { readRecords } from "../planning/records.ts";
import type { Candidate } from "../planning/plan.ts";
import { scoreSimilarity } from "../planning/similarity.ts";
import { normalizeTitle } from "../planning/texts.ts";
import { readTitle } from "../planning/titles.ts";
import { findCandidate } from "../sync/owner-pick.ts";
import type { Queue, QueuedIssue } from "../sync/queue.ts";
import { isSameId } from "../sync/values.ts";

const MAX_FOUND = 9;
const HAS_LETTERS = /[\p{L}\p{N}]/u;

export type Search = { found: Candidate[]; total: number };

export function searchRecords(
  { prepared }: Pick<Queue, "prepared">,
  { issue }: QueuedIssue,
  words: string,
): Search {
  const { input, tools } = prepared;
  const rank = words.trim()
    ? rankerFor(words)
    : (title: string) =>
        1 - scoreSimilarity(asProject(issue).title, title).score;
  const matches = readRecords(input, tools.fields)
    .flatMap(({ ref }) => {
      const place = String(ref.id) === words.trim() ? -1 : rank(ref.title);
      return place === undefined ? [] : [{ id: ref.id, place }];
    })
    .toSorted((a, b) => a.place - b.place || compareIds(a.id, b.id));
  const found = matches.slice(0, MAX_FOUND).flatMap(({ id }) => {
    const offered = issue.candidates.find(
      ({ record, canLink }) => canLink && isSameId(record.id, id),
    );
    const one = offered ?? findCandidate(prepared, asProject(issue), id);
    return one ? [one] : [];
  });
  return { found, total: matches.length };
}

function rankerFor(words: string): (title: string) => number | undefined {
  const asTyped = normalizeTitle(words);
  const { joined } = readTitle(words);
  const hasLetters = HAS_LETTERS.test(words);
  return (title) => {
    if (!asTyped) return undefined;
    const normalized = normalizeTitle(title);
    if (normalized === asTyped) return 1;
    if (normalized.startsWith(asTyped)) return 2;
    if (normalized.includes(asTyped)) return 3;
    return hasLetters && readTitle(title).joined.includes(joined)
      ? 4
      : undefined;
  };
}

function asProject({ project }: QueuedIssue["issue"]): ProjectRef {
  return project ?? { id: "", title: "" };
}

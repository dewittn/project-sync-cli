import { normalizeTitle } from "../planning/texts.ts";

export function withStatusTag(
  tags: readonly string[],
  status: string | null,
  statuses: readonly string[],
): string[] {
  const kept = tags.filter(
    (tag) =>
      (status !== null && isSameTag(tag, status)) ||
      !includesTag(statuses, tag),
  );
  if (status === null) return kept;
  return includesTag(kept, status) ? kept : [...kept, status];
}

export function haveSameTags(
  some: readonly string[],
  others: readonly string[],
): boolean {
  return (
    some.every((tag) => includesTag(others, tag)) &&
    others.every((tag) => includesTag(some, tag))
  );
}

function includesTag(tags: readonly string[], wanted: string): boolean {
  return tags.some((tag) => isSameTag(tag, wanted));
}

function isSameTag(one: string, other: string): boolean {
  return normalizeTitle(one) === normalizeTitle(other);
}

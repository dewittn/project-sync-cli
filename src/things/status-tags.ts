export function withStatusTag(
  tags: readonly string[],
  status: string,
  statuses: readonly string[],
): string[] {
  const kept = tags.filter(
    (tag) => isSameTag(tag, status) || !includesTag(statuses, tag),
  );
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
  return fold(one) === fold(other);
}

function fold(tag: string): string {
  return tag.normalize("NFC").toLowerCase();
}

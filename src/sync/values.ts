import type { RecordId } from "../planning/plan.ts";

export function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return "";
}

export function isSameId(
  one: RecordId | null | undefined,
  other: RecordId | null | undefined,
): boolean {
  if (one === null || one === undefined) return false;
  return String(one) === String(other);
}

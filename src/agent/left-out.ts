import type { Change } from "../sync/result.ts";
import { inQuotes, toOneLine } from "./one-line.ts";

const MAX_SHOWN = 100;

export function describeLeftOut(change: Change): string {
  const about = inQuotes(toOneLine(change.title) || "(no title)");
  if (change.action === "create") return `${about}: a new project`;
  return `${about}: ${Object.entries(change.new)
    .map(([name, value]) => describeValue(name, change.old[name], value))
    .join(", and ")}`;
}

function describeValue(name: string, old: unknown, next: unknown): string {
  if (name === "tags")
    return `the tags, from ${listTags(old)} to ${listTags(next)}`;
  return `the note, to ${inQuotes(shorten(toOneLine(String(next))))}`;
}

function listTags(tags: unknown): string {
  return Array.isArray(tags) && tags.length
    ? tags.map((tag) => inQuotes(toOneLine(String(tag)))).join(", ")
    : "none";
}

function shorten(text: string): string {
  const letters = [...text];
  return letters.length > MAX_SHOWN
    ? `${letters.slice(0, MAX_SHOWN).join("")}…`
    : text;
}

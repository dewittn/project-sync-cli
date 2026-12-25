import { Failure } from "../failure.ts";
import {
  type Decisions,
  parseDecisions,
  readLine,
  type SectionName,
} from "./decisions.ts";

export type DecisionLine = { section: SectionName; id: string; note: string };
export type DecisionsEdit = {
  add: DecisionLine[];
  remove: DecisionLine[];
};
export type EditDecisions = (edit: DecisionsEdit) => Promise<Decisions>;

type Line = { text: string; end: string };

const LINE = /([^\r\n]*)(\r\n|\r|\n|$)/g;
const HEADINGS: Record<SectionName, string> = {
  "ignored projects": "## Ignored projects",
  "ignored records": "## Ignored records",
  "deferred issues": "## Deferred issues",
  "reviewed merges": "## Reviewed merges",
};

export function editDecisions(
  text: string,
  { add, remove }: DecisionsEdit,
  file: string,
): string {
  const { deferred } = parseDecisions(text, file);
  const asked = remove.filter(
    ({ section, id, note }) =>
      section !== "deferred issues" || deferred.get(id) === note,
  );
  let edited = text;
  for (const { section, id } of asked) edited = removeItem(edited, section, id);
  for (const line of add) edited = addItem(edited, line);
  check(text, edited, { add, remove: asked }, file);
  return edited;
}

export function toNote(text: string): string {
  return text
    .toWellFormed()
    .replaceAll("\uFFFD", "?")
    .replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .trim();
}

function addItem(text: string, { section, id, note }: DecisionLine): string {
  const lines = split(text);
  const places = placesOf(lines);
  if (places.some((place) => place?.section === section && place.id === id))
    return text;
  const lineEnd = lines.find(({ end }) => end)?.end ?? "\n";
  const words = toNote(note);
  const item = words ? `- ${id} | ${words}` : `- ${id}`;
  const last = places.findLastIndex(
    (place, index) =>
      place?.section === section && lines[index]!.text.trim() !== "",
  );
  if (last === -1)
    return `${text}${text && !lines.at(-1)!.end ? lineEnd : ""}${lineEnd}${HEADINGS[section]}${lineEnd}${item}${lineEnd}`;
  const before = lines[last]!;
  const added = before.end
    ? { text: item, end: before.end }
    : { text: item, end: "" };
  before.end ||= lineEnd;
  return join(lines.toSpliced(last + 1, 0, added));
}

function removeItem(text: string, section: SectionName, id: string): string {
  const lines = split(text);
  const places = placesOf(lines);
  const kept = lines.filter(
    (_, index) => places[index]?.section !== section || places[index].id !== id,
  );
  if (kept.length === lines.length) return text;
  const wasLastOpen = lines.at(-1)!.end === "" && kept.at(-1) !== lines.at(-1);
  if (wasLastOpen && kept.length) kept.at(-1)!.end = "";
  return join(kept);
}

function split(text: string): Line[] {
  return [...text.matchAll(LINE)]
    .map(([, line = "", end = ""]) => ({ text: line, end }))
    .filter(({ text: line, end }) => line !== "" || end !== "");
}

function join(lines: Line[]): string {
  return lines.map(({ text, end }) => text + end).join("");
}

function placesOf(lines: Line[]) {
  let section: SectionName | undefined;
  return lines.map(({ text }) => {
    const read = readLine(text);
    if (read.kind === "section") section = read.section;
    if (!section) return undefined;
    return { section, id: read.kind === "item" ? read.id : null };
  });
}

function check(
  before: string,
  after: string,
  { add, remove }: DecisionsEdit,
  file: string,
): void {
  const expected = listAll(parseDecisions(before, file));
  for (const { section, id } of remove) expected.delete(`${section} ${id}`);
  for (const { section, id } of add) expected.add(`${section} ${id}`);
  const found = listAll(parseDecisions(after, file));
  if (
    found.size === expected.size &&
    [...expected].every((one) => found.has(one))
  )
    return;
  throw new Failure(
    `${file} could not be changed without losing something in it, so it was left as it is.`,
  );
}

function listAll({
  ignored,
  deferred,
  reviewedMerges,
}: Decisions): Set<string> {
  const under = (section: SectionName, ids: Iterable<string | number>) =>
    [...ids].map((id) => `${section} ${id}`);
  return new Set([
    ...under("ignored projects", ignored.projects),
    ...under("ignored records", ignored.records),
    ...under("deferred issues", deferred.keys()),
    ...under("reviewed merges", reviewedMerges),
  ]);
}

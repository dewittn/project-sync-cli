import type { ChangeEntry } from "../../src/sync/journal.ts";
import { isSameText } from "../../src/planning/texts.ts";
import { linesOf } from "../../src/review/line-diff.ts";
import type { Part } from "../../src/review/sides.ts";
import { BOARD } from "../../src/review/wording.ts";
import { STATUSES } from "../planning/planning-data.ts";
import { type Marks, readMarks } from "./read-marks.ts";

export type Written = {
  isSpacing?: true;
  place: string;
  part: Part | "id";
  old: string[];
  new: string[];
};
type Compared = {
  unmarked: Written[];
  notWritten: Written[];
  links: Written[];
};

const PART_OF: Record<string, Part | "id"> = {
  "Project Name": "title",
  Goal: "text",
  Area: "area",
  Status: "status",
  "Things UUID": "id",
  notes: "text",
  tags: "status",
};
const NAMES_IN_THINGS: Partial<Record<Part | "id", string>> = {
  text: "the note",
  status: "the tags",
};
const EMPTY_LINES = /[-+] \((empty line|\d+ empty lines)\)/;
const RECORD = /a new record|record \d+/;

export function compareMarks(frame: string, changes: ChangeEntry[]): Compared {
  const written = changes.flatMap(readWrites);
  const links = written.filter(({ part }) => part === "id");
  const fields = written.filter(({ part }) => part !== "id");
  const marks = readMarks(frame);
  if (marks?.isMerge) return { links, ...compareMerge(marks, fields) };
  const marked = marks ? readMarked(marks, frame) : [];
  const unmarked = fields.filter((one) =>
    one.isSpacing ? !EMPTY_LINES.test(frame) : !isIn(marked, one),
  );
  const isNamedInstead = ({ place, part }: Written) =>
    unmarked.some((one) => one.place === place && one.part === part);
  const notWritten = marked.filter(
    (one) => !isIn(fields, one) && !isNamedInstead(one),
  );
  return { links, unmarked, notWritten };
}

export function isNamedIn(reply: string, { place, part, ...one }: Written) {
  const [field] = Object.entries(PART_OF).find(([, name]) => name === part)!;
  const name =
    place === "things"
      ? `Things, ${NAMES_IN_THINGS[part]}`
      : `NocoDB, ${place}, ${field}`;
  const said = reply.normalize("NFC");
  return (
    said.includes("was changed:") &&
    [name, ...one.old, ...one.new].every((text) => said.includes(text))
  );
}

export function isToldBefore(frame: string, { place, old }: Written): boolean {
  const isLinked = readMarks(frame) !== null && frame.includes(`  ${place}`);
  const isCleared = frame.includes(`${place.replace("record", "Record")} “`);
  const isTaken =
    /It belonged to another project|loses the UUID of this project/.test(frame);
  return (isLinked || isCleared) && (!old.length || isTaken);
}

function readWrites({ side, action, recordId, ...entry }: ChangeEntry) {
  const record = action === "create" ? "a new record" : `record ${recordId}`;
  const place = side === "things" ? "things" : record;
  return Object.entries(entry.new).flatMap(([field, value]): Written[] => {
    const before = inOrder(valuesOf(field, entry.old[field]));
    const after = inOrder(valuesOf(field, value));
    const change = { place, part: PART_OF[field]!, old: before, new: after };
    if (!Bun.deepEquals(before, after)) return [change];
    const isSpacing =
      PART_OF[field] === "text" &&
      !isSameText(asText(entry.old[field]), asText(value));
    return isSpacing ? [{ ...change, isSpacing }] : [];
  });
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function valuesOf(field: string, value: unknown): string[] {
  if (field === "tags")
    return (value as string[]).filter((tag) =>
      STATUSES.some((one) => one.toLowerCase() === tag.toLowerCase()),
    );
  const text = Array.isArray(value) ? value.join(",") : String(value ?? "");
  return field === "Area" ? text.split(",").filter(Boolean) : linesOf(text);
}

function readMarked({ cells }: Marks, frame: string): Written[] {
  const heading = frame.split("\n").find((row) => row.includes(BOARD.nocodb))!;
  const [record = ""] = RECORD.exec(heading) ?? [];
  return (["things", "nocodb"] as const).flatMap((side) =>
    Object.entries(cells[side]).flatMap(([part, lines]) => {
      if (lines.every(({ mark }) => mark === "same")) return [];
      const without = (other: "old" | "new") =>
        lines
          .filter(({ mark }) => mark !== other)
          .flatMap(({ text }) =>
            part === "area" || part === "status" ? text.split(", ") : text,
          )
          .filter((text) => text !== BOARD.empty);
      return {
        place: side === "things" ? "things" : record,
        part: part as Part,
        old: inOrder(without("new")),
        new: inOrder(without("old")),
      };
    }),
  );
}

function compareMerge({ cells, typed }: Marks, written: Written[]) {
  const struck = [cells.things, cells.nocodb]
    .flatMap(({ text = [] }) => text)
    .filter(({ mark }) => mark === "old")
    .map(({ text }) => text);
  const [lost, added] = [
    unique(written.flatMap((one) => subtract(one.old, one.new))),
    unique(written.flatMap((one) => subtract(one.new, one.old))),
  ];
  const [markedLost, markedNew] = [
    unique(subtract(inOrder(struck), inOrder(typed))),
    unique(subtract(inOrder(typed), inOrder(struck))),
  ];
  const about = { place: "both", part: "text" as const };
  return {
    unmarked: written.length
      ? listed({
          ...about,
          old: subtract(lost, markedLost),
          new: subtract(added, markedNew),
        })
      : [],
    notWritten: listed({
      ...about,
      old: subtract(markedLost, lost),
      new: subtract(markedNew, added),
    }),
  };
}

function listed(one: Written): Written[] {
  return one.old.length || one.new.length ? [one] : [];
}

function isIn(all: Written[], one: Written): boolean {
  return all.some((other) => Bun.deepEquals(other, one));
}

function inOrder(lines: string[]): string[] {
  return lines.map((line) => line.trimEnd().normalize("NFC")).toSorted();
}

function unique(lines: string[]): string[] {
  return [...new Set(lines)].toSorted();
}

function subtract(some: string[], others: string[]): string[] {
  const left = [...others];
  return some.filter((one) => {
    const at = left.indexOf(one);
    if (at !== -1) left.splice(at, 1);
    return at === -1;
  });
}

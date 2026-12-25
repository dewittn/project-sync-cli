import { splitGraphemes, widthOf } from "../../src/prompts/text-width.ts";
import type { Part } from "../../src/review/sides.ts";
import { BOARD, PART_NAMES } from "../../src/review/wording.ts";

type Mark = "same" | "old" | "new";
type MarkedLine = { mark: Mark; text: string };
type SideName = "things" | "nocodb";
export type Marks = {
  isMerge: boolean;
  typed: string[];
  cells: Record<SideName, Partial<Record<Part, MarkedLine[]>>>;
};

const EMPTY_LINES = /^\((empty line|\d+ empty lines)\)$/;
const MARGIN = 1;
const LABEL = 12;
const GAP = 2;
const WIDTH = 138;
const PARTS = Object.entries(PART_NAMES) as [Part, string][];

export function readMarks(frame: string): Marks | null {
  const rows = frame.split("\n");
  const start = rows.findIndex(
    (row) => row.includes(BOARD.things) && row.includes(BOARD.nocodb),
  );
  if (start === -1) return null;
  const isMerge = rows[start]!.includes(BOARD.noteBefore);
  const label = isMerge ? 0 : LABEL;
  const width = Math.floor((WIDTH - label - GAP) / 2);
  const left = MARGIN + label;
  const marks: Marks = {
    isMerge,
    typed: isMerge ? typedBefore(rows, start) : [],
    cells: { things: {}, nocodb: {} },
  };
  let part: Part = "text";
  for (const row of rows.slice(start + 1)) {
    if (!row.trim()) break;
    const name = cellsOf(row, MARGIN, label).replace("≠", "").trim();
    part = PARTS.find(([, one]) => one === name)?.[0] ?? part;
    addTo(marks.cells.things, part, cellsOf(row, left, width));
    addTo(marks.cells.nocodb, part, cellsOf(row, left + width + GAP, width));
  }
  return marks;
}

function typedBefore(rows: string[], start: number): string[] {
  const input = rows
    .slice(0, start)
    .find((row) => row.startsWith(` ${BOARD.newText}  `));
  if (input) return [input.slice(BOARD.newText.length + 3).trim()];
  const heading = rows.findIndex((row) => row.trim() === BOARD.newText);
  if (heading === -1) return [];
  const cell: Partial<Record<Part, MarkedLine[]>> = {};
  for (const row of rows.slice(heading + 1, start))
    addTo(cell, "text", cellsOf(row, MARGIN, WIDTH));
  return (cell.text ?? []).map(({ text }) => text);
}

function addTo(
  side: Partial<Record<Part, MarkedLine[]>>,
  part: Part,
  cell: string,
): void {
  const text = cell.slice(2).trimEnd();
  if (!text || EMPTY_LINES.test(text)) return;
  const sign = cell.slice(0, 2);
  const mark = sign === "- " ? "old" : sign === "+ " ? "new" : "same";
  (side[part] ??= []).push({ mark, text });
}

function cellsOf(row: string, from: number, width: number): string {
  let at = 0;
  let found = "";
  for (const letter of splitGraphemes(row)) {
    if (at >= from && at < from + width) found += letter;
    at += widthOf(letter);
  }
  return found;
}

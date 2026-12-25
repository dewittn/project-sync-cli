import {
  bold,
  fitRow,
  help,
  padRow,
  type Row,
  span,
  type Style,
  type Tone,
  widthOfRow,
  wrapText,
} from "../prompts/styled.ts";
import { compareLines, type Line, linesOf } from "./line-diff.ts";
import type { MergedTexts, Preview } from "./preview.ts";
import { type Cell, type Part, PARTS } from "./sides.ts";
import {
  BOARD,
  PART_NAMES,
  sayEmptyLines,
  sayMoreLines,
  sayRecord,
  saySameLines,
  sayState,
} from "./wording.ts";

export type Table = { rows: Row[]; isCut: boolean };

type Column = {
  tone: Tone;
  heading: Row;
  cells: Record<Part, Cell> | null;
  nothing: string;
};
type Block = { part: Part; label: Row; sides: Row[][] };
type Room = { width: number; rows: number };

export const MIN_SIDE_BY_SIDE = 78;
const LABEL_WIDTH = 12;
const GAP = 2;
const MARKS: Record<Line["mark"], { sign: string; style: Style }> = {
  same: { sign: "  ", style: {} },
  old: { sign: "- ", style: { tone: "lost", withoutColour: "-│" } },
  new: { sign: "+ ", style: { tone: "new", withoutColour: "+│" } },
};

export function drawTable(preview: Preview, room: Room): Table {
  const { merged } = preview;
  if (merged) return drawMerged(merged, room);
  const columns = columnsOf(preview);
  return room.width < MIN_SIDE_BY_SIDE
    ? drawStacked(preview, columns, room)
    : drawBeside(preview, columns, room);
}

function columnsOf({ sides }: Preview): [Column, Column] {
  const { things, nocodb } = sides;
  const status = things && { ...things.status, now: sayState(things) };
  return [
    {
      tone: "things",
      heading: [bold(`  ${BOARD.things}`, "things")],
      cells: things && { ...things, status: status! },
      nothing: BOARD.noProject,
    },
    {
      tone: "nocodb",
      heading: [
        bold(`  ${BOARD.nocodb}`, "nocodb"),
        help(`  ${sayRecord(sides)}`),
      ],
      cells: nocodb,
      nothing: BOARD.noRecord,
    },
  ];
}

function drawBeside(
  { sides }: Preview,
  columns: [Column, Column],
  { width, rows }: Room,
): Table {
  const side = Math.floor((width - LABEL_WIDTH - GAP) / 2);
  const isDiffering = (part: Part) => sides.differing.includes(part);
  const blockOf = (part: Part, limit: number): Block => ({
    part,
    label: labelOf(part, isDiffering(part)),
    sides: columns.map((column) =>
      cellRows(column, part, {
        width: side,
        limit,
        isDiffering: isDiffering(part),
      }),
    ),
  });
  const short = PARTS.filter((part) => part !== "text").flatMap((part) =>
    beside(blockOf(part, 2), side),
  );
  const limit = Math.max(rows - short.length - 1, 1);
  const whole = beside(blockOf("text", Infinity), side);
  const text =
    whole.length > limit ? beside(blockOf("text", limit), side) : whole;
  const heading = beside(
    {
      part: "title",
      label: [],
      sides: columns.map(({ heading: one }) => [one]),
    },
    side,
  );
  return {
    rows: [...heading, ...short, ...text],
    isCut: whole.length > limit,
  };
}

function drawStacked(
  { sides }: Preview,
  columns: [Column, Column],
  { width, rows }: Room,
): Table {
  const room = width - LABEL_WIDTH;
  const draw = (limit: number) =>
    columns.map((column) => {
      const parts = column.cells ? PARTS : (["title"] as const);
      return [
        column.heading,
        ...parts.flatMap((part) => {
          const isDiffering = sides.differing.includes(part);
          const cell = cellRows(column, part, {
            width: room,
            limit: part === "text" ? limit : 2,
            isDiffering,
          });
          return beside(
            { part, label: labelOf(part, isDiffering), sides: [cell] },
            room,
          );
        }),
      ];
    });
  const whole = draw(Infinity).flat();
  const isCut = whole.length > rows;
  if (!isCut) return { rows: whole, isCut };
  const fixed = draw(1).flat().length - 2;
  return {
    rows: draw(Math.max(Math.floor((rows - fixed) / 2), 1)).flat(),
    isCut,
  };
}

function drawMerged(
  { note, goal, keepsNote, keepsGoal, typed }: MergedTexts,
  { width, rows }: Room,
): Table {
  const isBeside = width >= MIN_SIDE_BY_SIDE;
  const side = isBeside ? Math.floor((width - GAP) / 2) : width;
  const isTyped = typed !== null;
  const added = isTyped
    ? [
        [bold(BOARD.newText)],
        ...drawLines([{ text: typed, mark: "new" }], { width, limit: 4 }),
        [],
      ]
    : [];
  const texts = [
    { tone: "things" as const, text: note, isKept: keepsNote && !isTyped },
    { tone: "nocodb" as const, text: goal, isKept: keepsGoal && !isTyped },
  ];
  const draw = (limit: number) => {
    const drawn = texts.map(({ tone, text, isKept }) => [
      [
        bold(`  ${tone === "things" ? BOARD.things : BOARD.nocodb}`, tone),
        help(`  ${tone === "things" ? BOARD.noteBefore : BOARD.goalBefore}`),
      ],
      ...drawLines(
        linesOf(text).map((line) => ({
          text: line,
          mark: isKept ? "same" : "old",
        })),
        { width: side, limit },
      ),
    ]);
    return isBeside
      ? zip(drawn, side)
      : drawn.flatMap((one, index) => (index ? [[], ...one] : one));
  };
  const room = rows - added.length;
  const whole = draw(Infinity);
  const isCut = whole.length > room;
  const limit = isBeside ? room - 1 : Math.floor((room - 3) / 2);
  const shown = isCut ? draw(Math.max(limit, 1)) : whole;
  return { rows: [...added, ...shown], isCut };
}

function labelOf(part: Part, isDiffering: boolean): Row {
  const name = PART_NAMES[part].padEnd(LABEL_WIDTH - 2);
  return isDiffering ? [bold(`${name}≠ `)] : [help(`${name}  `)];
}

function beside({ label, sides }: Block, width: number): Row[] {
  return zip(sides, width).map((row, index) => [
    ...padRow(index ? [] : label, LABEL_WIDTH),
    ...row,
  ]);
}

function zip(sides: Row[][], width: number): Row[] {
  const height = Math.max(...sides.map((rows) => rows.length));
  return Array.from({ length: height }, (_, index) =>
    sides.flatMap((rows, column) => [
      ...(column ? [span(" ".repeat(GAP))] : []),
      ...padRow(rows[index] ?? [], width),
    ]),
  );
}

type CellRoom = { width: number; limit: number };

function cellRows(
  { cells, nothing, tone }: Column,
  part: Part,
  { isDiffering, ...room }: CellRoom & { isDiffering: boolean },
): Row[] {
  if (!cells) return [part === "title" ? [help(`  ${nothing}`)] : []];
  const { now, then } = cells[part];
  const isChanging = then !== null && then.trim() !== now.trim();
  if (isChanging)
    return drawLines(changedLines(part, now, then), {
      width: room.width,
      limit: part === "text" ? room.limit : Infinity,
    });
  const lines = linesOf(now);
  if (!lines.length) return [[help(`  ${BOARD.empty}`)]];
  const style = isDiffering ? { tone, isBold: true } : {};
  return limitRows(
    lines
      .flatMap((line) => wrapText(line, room.width - 2, style))
      .map((row) => [span("  "), ...row]),
    room,
  );
}

function changedLines(part: Part, now: string, then: string): Line[] {
  if (part === "text") return compareLines(now, then);
  return [
    ...(now.trim() ? [{ text: now, mark: "old" as const }] : []),
    { text: then.trim() || BOARD.empty, mark: "new" as const },
  ];
}

function drawLines(lines: Line[], { width, limit }: CellRoom): Row[] {
  const draw = (shown: Line[]) =>
    shown.flatMap(({ text, mark }) => {
      const { sign, style } = MARKS[mark];
      const { tone } = style;
      return wrapText(text, width - sign.length).map(([one]): Row => [
        span(sign, style),
        { ...one!, ...(tone ? { tone } : {}) },
      ]);
    });
  const counted = countEmpty(lines);
  const whole = draw(counted);
  if (whole.length <= limit) return whole;
  return limitRows(draw(foldSame(counted)), { width, limit });
}

function countEmpty(lines: Line[]): Line[] {
  const counted: Line[] = [];
  let empty = 0;
  for (const [index, { text, mark }] of lines.entries()) {
    if (text) {
      counted.push({ text, mark });
      continue;
    }
    empty++;
    const next = lines[index + 1];
    if (next?.text === "" && next.mark === mark) continue;
    counted.push({ text: sayEmptyLines(empty), mark });
    empty = 0;
  }
  return counted;
}

function foldSame(lines: Line[]): Line[] {
  if (lines.every(({ mark }) => mark === lines[0]!.mark)) return lines;
  const folded: Line[] = [];
  let same: Line[] = [];
  const flush = () => {
    if (same.length > 1)
      folded.push({ text: saySameLines(same.length), mark: "same" });
    else folded.push(...same);
    same = [];
  };
  for (const line of lines) {
    if (line.mark === "same") {
      same.push(line);
      continue;
    }
    flush();
    folded.push(line);
  }
  flush();
  return folded;
}

export function limitRows(rows: Row[], { width, limit }: CellRoom): Row[] {
  if (rows.length <= limit) return rows;
  if (limit <= 1) {
    const more = [span(" "), ...drawMore(rows.slice(1))];
    return [[...fitRow(rows[0]!, width - widthOfRow(more)), ...more]];
  }
  return [...rows.slice(0, limit - 1), drawMore(rows.slice(limit - 1))];
}

function drawMore(hidden: Row[]): Row {
  const signs = (["old", "new"] as const).flatMap((mark) => {
    const { sign, style } = MARKS[mark];
    const tone = style.tone!;
    const isHidden = hidden.flat().some((one) => one.tone === tone);
    return isHidden ? [span(sign, { tone })] : [];
  });
  return [help("… "), ...signs, help(sayMoreLines(hidden.length))];
}

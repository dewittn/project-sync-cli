import type { Size } from "../prompts/canvas.ts";
import type { Line } from "../prompts/line-editor.ts";
import {
  bold,
  help,
  padRow,
  type Row,
  span,
  type Style,
  type Tone,
  wrapText,
} from "../prompts/styled.ts";
import { splitGraphemes, takeEnd, widthOf } from "../prompts/text-width.ts";
import type { Board, Entry } from "./board.ts";
import { drawTable, limitRows, MIN_SIDE_BY_SIDE } from "./draw-table.ts";
import type { Preview } from "./preview.ts";
import {
  BOARD,
  type Group,
  GROUPS,
  type Label,
  sayCount,
  sayMore,
} from "./wording.ts";

export type Question = {
  title: string;
  matter: string;
  asked: string | null;
  chooser: Chooser;
  preview: Preview | null;
  problem?: string | undefined;
};
export type Chooser =
  | { kind: "menu"; labels: Label[]; index: number; heading?: string }
  | {
      kind: "search";
      line: Line;
      labels: Label[];
      index: number;
      hint: string;
    }
  | { kind: "text"; line: Line };

export type Seen = "all" | "all but some text" | "not all";
type Layout = { rows: Row[]; seen: Seen };
type Lines = { rows: Row[]; focus: number };
type Choices = Lines & { above: Row[] };

const MAX_WIDTH = 140;
const MARGIN = " ";
const NUMBER_WIDTH = 3;
const POINTER = "❯ ";
const NO_POINTER = "  ";
const MARKED = { tone: "pointer", isBold: true } as const;
const MAX_TITLE_SHARE = 0.45;
const MAX_NOTICE_ROWS = 8;
const MAX_MATTER_ROWS = 4;
const MAX_SAID_ROWS = 5;
const MIN_COLUMNS = 40;
const GROUP_TONES: Record<Group, Tone> = {
  asked: "waiting",
  unclear_creation: "deciding",
  unmatched_project: "deciding",
  ambiguous_match: "deciding",
  uuid_conflict: "deciding",
  project_completed: "looking",
  invalid_value: "looking",
  write_failed: "looking",
  notes_merged: "looking",
};
const MIN_LIST_ROWS = 3;
const FIXED_ROWS = 4;
const ROWS_AROUND_NOTICE = 5;
const ROWS_AROUND_LIST = 3;
const ROWS_AROUND_SAID = 2;
const MIN_TABLE_ROWS = 5;
const MIN_STACKED_ROWS = 10;

export function drawMessage(text: string) {
  return ({ columns }: Size): Row[] => [
    [],
    ...indent(wrapText(text, widthFor(columns))),
  ];
}

export function drawBoard(board: Board, notice: string, busy = "") {
  return ({ columns, rows }: Size): Row[] => {
    const width = widthFor(columns);
    const { entries, isTrial } = board;
    const done = entries.filter(({ state }) => state === "done").length;
    const top: Row[] = [
      [
        bold(BOARD.title),
        help(`  ${sayCount(entries.length - done, done)}`),
        ...(isTrial ? [help(`   ${BOARD.trial}`)] : []),
      ],
      [],
    ];
    const whole = drawNotice(notice, width);
    const mostSaid = rows - ROWS_AROUND_NOTICE - MIN_LIST_ROWS;
    const said = limit(whole, Math.min(mostSaid, MAX_NOTICE_ROWS));
    const keys =
      said.length < whole.length
        ? addKey(BOARD.listKeys, BOARD.space, width)
        : BOARD.listKeys;
    const bottom: Row[] = [
      ...(said.length ? [[], ...said] : []),
      [],
      [busy ? bold(busy) : help(keys)],
    ];
    const room = rows - top.length - bottom.length;
    const airy = listEntries(board, width, true);
    const listed =
      airy.rows.length <= room ? airy : listEntries(board, width, false);
    const body = scrollTo(listed, Math.max(room, 1));
    return indent(pin([...top, ...body], bottom, rows));
  };
}

export function drawQuestion(question: Question) {
  return ({ columns, rows }: Size): Row[] =>
    layOut(question, columns, rows).rows;
}

export function howMuchIsSeen(
  question: Question,
  { columns, rows }: Size,
): Seen {
  if (!question.preview || columns < MIN_COLUMNS) return "not all";
  return layOut(question, columns, rows).seen;
}

export function drawNotice(notice: string, width: number): Row[] {
  return notice ? wrapText(notice, width) : [];
}

export function drawWholePreview(preview: Preview, width: number): Row[] {
  const { rows } = drawTable(preview, { width, rows: Infinity });
  return [...rows, [], ...preview.says.flatMap((one) => wrapText(one, width))];
}

export function drawWhole(
  content: (width: number) => Row[],
  scroll: { top: number },
) {
  return ({ columns, rows }: Size): Row[] => {
    const all = content(widthFor(columns));
    const room = Math.max(rows - 2, 1);
    scroll.top = Math.min(scroll.top, Math.max(all.length - room, 0));
    const shown = all.slice(scroll.top, scroll.top + room);
    return indent(pin(shown, [[], [help(BOARD.textKeys)]], rows));
  };
}

function drawTop(
  { title, matter, asked }: Pick<Question, "title" | "matter" | "asked">,
  width: number,
  room: number,
): Row[] {
  const said = limit(
    asked ? wrapText(asked, width, { isBold: true }) : [],
    Math.min(Math.floor(room / 2), MAX_MATTER_ROWS),
  );
  const left = Math.min(room - said.length, MAX_MATTER_ROWS);
  return [[bold(title)], ...limit(wrapText(matter, width), left), ...said, []];
}

function layOut(
  { chooser, preview, problem, ...about }: Question,
  columns: number,
  rows: number,
): Layout {
  const width = widthFor(columns);
  const top = drawTop(about, width, rows - FIXED_ROWS - MIN_LIST_ROWS);
  const room = rows - top.length - ROWS_AROUND_LIST;
  const says = problem ? [problem] : (preview?.says ?? []);
  const allSaid = says.flatMap((one) => wrapText(one, width));
  const mostSaid = room - MIN_LIST_ROWS - ROWS_AROUND_SAID;
  if (problem && allSaid.length > mostSaid && about.matter !== problem)
    return layOut(
      { ...about, matter: problem, asked: null, chooser, preview },
      columns,
      rows,
    );
  const shown = limit(allSaid, Math.min(mostSaid, MAX_SAID_ROWS));
  const said = shown.length ? [[], ...shown] : [];
  const minTable = width < MIN_SIDE_BY_SIDE ? MIN_STACKED_ROWS : MIN_TABLE_ROWS;
  const mostListed = room - said.length - (preview ? minTable : 0);
  const { above, ...choices } = drawChooser(chooser, width);
  const listRoom = Math.max(mostListed, MIN_LIST_ROWS) - above.length;
  const list = [...above, ...scrollTo(choices, Math.max(listRoom, 1))];
  const tableRoom = Math.max(room - said.length - list.length, 0);
  const table = preview
    ? drawTable(preview, { width, rows: tableRoom })
    : { rows: [], isCut: false };
  const isAllThere =
    shown.length === allSaid.length && table.rows.length <= tableRoom;
  const isCut = table.isCut || !isAllThere;
  const body = [
    ...top,
    ...list,
    [],
    ...cutTo(table.rows, width, tableRoom),
    ...said,
  ];
  const bottom: Row[] = [[], [help(keysFor(chooser, isCut, width))]];
  return {
    rows: indent(pin(body, bottom, rows)),
    seen: !isAllThere ? "not all" : isCut ? "all but some text" : "all",
  };
}

function cutTo(rows: Row[], width: number, limit: number): Row[] {
  return limit > 0 ? limitRows(rows, { width, limit }) : [];
}

function keysFor({ kind }: Chooser, isCut: boolean, width: number): string {
  const keys = {
    menu: BOARD.menuKeys,
    search: BOARD.searchKeys,
    text: BOARD.typeKeys,
  }[kind];
  if (!isCut) return keys;
  return addKey(keys, kind === "menu" ? BOARD.space : BOARD.tab, width);
}

function addKey(keys: string, key: string, width: number): string {
  const all = `${keys}   ${key}`;
  return widthOf(all) <= width ? all : `${key}   ${keys}`;
}

function drawChooser(chooser: Chooser, width: number): Choices {
  if (chooser.kind === "text")
    return {
      above: [drawInput(BOARD.newText, chooser.line, width, "")],
      rows: [],
      focus: 0,
    };
  const { labels, index } = chooser;
  const rows = labels.map((label, at) => drawLabel(label, at, at === index));
  const above: Row[] =
    chooser.kind === "search"
      ? [
          drawInput(BOARD.search, chooser.line, width, BOARD.lookingFor),
          ...(chooser.hint ? [[help(chooser.hint)]] : []),
        ]
      : chooser.heading
        ? [[bold(chooser.heading)]]
        : [];
  return { above, rows, focus: index };
}

function drawLabel(
  { text, name = "", tail = "" }: Label,
  at: number,
  isMarked: boolean,
): Row {
  const row: Row = [
    ...drawPointer(at + 1, isMarked),
    span(text, isMarked ? MARKED : {}),
    ...(name ? [span(name, isMarked ? MARKED : { tone: "nocodb" })] : []),
  ];
  return tail ? [...row, help(`  ${tail}`)] : row;
}

function drawPointer(number: number, isMarked: boolean): Row {
  const text = String(number).padEnd(NUMBER_WIDTH);
  return isMarked
    ? [span(`${POINTER}${text}`, MARKED)]
    : [span(NO_POINTER), help(text)];
}

function drawInput(
  label: string,
  { before, after }: Line,
  width: number,
  placeholder: string,
): Row {
  const room = Math.max(width - label.length - 4, 1);
  const shown = takeEnd(before, room);
  const [under = " ", ...rest] = splitGraphemes(after);
  const isEmpty = !before && !after;
  return [
    bold(`${label}  `),
    span(shown),
    span(under, { isCursor: true }),
    isEmpty ? help(placeholder) : span(rest.join("")),
  ];
}

function listEntries(
  { entries, pointer }: Board,
  width: number,
  isAiry: boolean,
): Lines {
  const widest = Math.max(...entries.map(({ title }) => widthOf(title)), 0);
  const titleWidth = Math.min(widest, Math.floor(width * MAX_TITLE_SHARE));
  const rows: Row[] = [];
  let focus = 0;
  let last: Entry["group"] | undefined;
  for (const entry of entries) {
    if (entry.group !== last) {
      if (isAiry && last) rows.push([]);
      const open = entries.filter(
        ({ group, state }) => group === entry.group && state !== "done",
      ).length;
      rows.push([
        bold(GROUPS[entry.group], GROUP_TONES[entry.group]),
        help(open ? `  ${open}` : ""),
      ]);
      last = entry.group;
    }
    const isMarked = entry.id === pointer;
    if (isMarked) focus = rows.length;
    rows.push(drawEntry(entry, isMarked, titleWidth));
  }
  return { rows, focus };
}

function drawEntry(
  { number, title, detail, state, outcome }: Entry,
  isMarked: boolean,
  titleWidth: number,
): Row {
  const name = (style: Style) => padRow([span(title, style)], titleWidth);
  if (state === "done")
    return [
      span(NO_POINTER),
      span("✓".padEnd(NUMBER_WIDTH), { tone: "new" }),
      ...name({ tone: "help" }),
      span(`  ${outcome}`),
    ];
  return [
    ...drawPointer(number, isMarked),
    ...name(isMarked ? MARKED : {}),
    help(`  ${state === "later" ? BOARD.later : detail}`),
  ];
}

function scrollTo({ rows, focus }: Lines, room: number): Row[] {
  if (rows.length <= room) return rows;
  const start = Math.min(
    Math.max(focus - Math.floor(room / 2), 0),
    rows.length - room,
  );
  const end = start + room;
  const shown = rows.slice(start, end);
  const isAbove = start > 0 && focus > start;
  const isBelow = end < rows.length && focus < end - 1;
  if (isAbove) shown[0] = [help(`  ${sayMore(start + 1, "above")}`)];
  if (isBelow)
    shown[shown.length - 1] = [
      help(`  ${sayMore(rows.length - end + 1, "below")}`),
    ];
  return shown;
}

function pin(body: Row[], bottom: Row[], rows: number): Row[] {
  const room = Math.max(rows - bottom.length, 0);
  const shown = body.slice(0, room);
  const missing = Array.from({ length: room - shown.length }, (): Row => []);
  return [...shown, ...missing, ...bottom];
}

function limit(rows: Row[], max: number): Row[] {
  if (rows.length <= max) return rows;
  if (max <= 0) return [];
  if (max === 1) return [[...rows[0]!, help(" …")]];
  return [...rows.slice(0, max - 1), [help("…")]];
}

function indent(rows: Row[]): Row[] {
  return rows.map((row) => (row.length ? [span(MARGIN), ...row] : row));
}

function widthFor(columns: number): number {
  return Math.max(Math.min(columns, MAX_WIDTH) - 2 * MARGIN.length, 10);
}

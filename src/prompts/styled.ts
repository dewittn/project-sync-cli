import {
  shorten,
  splitGraphemes,
  toSafeText,
  widthOf,
  wrap,
} from "./text-width.ts";

export type Tone =
  | "things"
  | "nocodb"
  | "new"
  | "lost"
  | "help"
  | "pointer"
  | "waiting"
  | "deciding"
  | "looking";
export type Style = {
  tone?: Tone;
  isBold?: boolean;
  isCursor?: boolean;
  withoutColour?: string;
};
export type Span = Style & { text: string };
export type Row = Span[];

const START = "\u001b[";
const RESET = `${START}0m`;
const BOLD = 1;
const DIM = 2;
const REVERSED = 7;
const COLOURS: Record<Exclude<Tone, "help">, string> = {
  things: "36",
  nocodb: "35",
  new: "32",
  lost: "31",
  pointer: "33",
  waiting: "7;34",
  deciding: "34",
  looking: "94",
};

export function span(text: string, style: Style = {}): Span {
  return { ...style, text: toSafeText(text).replaceAll("\n", " ") };
}

export function help(text: string): Span {
  return span(text, { tone: "help" });
}

export function bold(text: string, tone?: Tone): Span {
  return span(text, { isBold: true, ...(tone ? { tone } : {}) });
}

export function widthOfRow(row: Row): number {
  return row.reduce((sum, { text }) => sum + widthOf(text), 0);
}

export function fitRow(row: Row, width: number): Row {
  if (widthOfRow(row) <= width) return row;
  let room = width;
  const fitted: Row = [];
  for (const one of row) {
    const isLast = widthOf(one.text) >= room;
    if (room <= 0) break;
    fitted.push(isLast ? { ...one, text: cut(one.text, room) } : one);
    if (isLast) break;
    room -= widthOf(one.text);
  }
  return fitted;
}

export function padRow(row: Row, width: number): Row {
  const fitted = fitRow(row, width);
  const missing = width - widthOfRow(fitted);
  return missing > 0 ? [...fitted, { text: " ".repeat(missing) }] : fitted;
}

export function wrapText(
  text: string,
  width: number,
  style: Style = {},
): Row[] {
  return wrap(toSafeText(text), Math.max(width, 1))
    .split("\n")
    .map((line) => [span(line, style)]);
}

export function toAnsi(row: Row, hasColour: boolean): string {
  return row
    .map(({ text: coloured, tone, isBold, isCursor, withoutColour }) => {
      const text = (hasColour ? undefined : withoutColour) ?? coloured;
      const codes = [
        ...(isBold ? [BOLD] : []),
        ...(tone === "help" ? [DIM] : []),
        ...(isCursor ? [REVERSED] : []),
        ...(tone && tone !== "help" && hasColour ? [COLOURS[tone]] : []),
      ];
      return codes.length ? `${START}${codes.join(";")}m${text}${RESET}` : text;
    })
    .join("");
}

function cut(text: string, width: number): string {
  if (widthOf(text) > width) return shorten(text, width);
  const letters = splitGraphemes(text);
  return `${letters.slice(0, -1).join("")}…`;
}

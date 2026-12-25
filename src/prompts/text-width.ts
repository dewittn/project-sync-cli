const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WIDE =
  /\p{Emoji_Presentation}|\p{Regional_Indicator}|\uFE0F|[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF01-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;
const NO_WIDTH = /^[\p{Mark}\p{Format}]+$/u;
const UNSAFE =
  /[^\P{Control}\n]|[\u061C\u200E\u200F\u2028-\u202E\u2066-\u2069]/gu;
const INDENT = /^\s*(\| |\d+ {2})?/;
const HANGING = 2;
const MIN_ROOM = 10;

export function splitGraphemes(text: string): string[] {
  return Array.from(GRAPHEMES.segment(text), ({ segment }) => segment);
}

export function widthOf(text: string): number {
  return splitGraphemes(text).reduce((sum, one) => sum + widthOfOne(one), 0);
}

export function toSafeText(text: string): string {
  return text.toWellFormed().replaceAll("\t", " ").replace(UNSAFE, "");
}

export function shorten(text: string, width: number): string {
  if (widthOf(text) <= width) return text;
  return `${takeStart(text, width - 1)}…`;
}

export function takeStart(text: string, width: number): string {
  return takeWithin(splitGraphemes(text), width).join("");
}

export function takeEnd(text: string, width: number): string {
  return takeWithin(splitGraphemes(text).toReversed(), width)
    .toReversed()
    .join("");
}

export function wrap(text: string, width: number): string {
  return text
    .split("\n")
    .flatMap((line) => wrapLine(line, width))
    .join("\n");
}

function wrapLine(line: string, width: number): string[] {
  if (widthOf(line) <= width) return [line];
  const [start] = INDENT.exec(line)!;
  const isQuoted = start.endsWith("| ");
  const hanging = isQuoted
    ? start
    : " ".repeat(start.length || (line.startsWith(" ") ? HANGING : 0));
  const room = Math.max(width - widthOf(start), MIN_ROOM);
  const rows = [""];
  for (const word of line.slice(start.length).split(/(?<= )/)) {
    if (widthOf(rows.at(-1)! + word.trimEnd()) <= room) {
      rows.push(rows.pop()! + word);
      continue;
    }
    if (rows.at(-1)) rows.push("");
    for (const letter of splitGraphemes(word)) {
      if (widthOf(rows.at(-1)! + letter) > room && letter !== " ")
        rows.push("");
      rows.push(rows.pop()! + letter);
    }
  }
  return rows.map((row, index) => ((index ? hanging : start) + row).trimEnd());
}

function takeWithin(letters: string[], width: number): string[] {
  let used = 0;
  const end = letters.findIndex((one) => (used += widthOfOne(one)) > width);
  return end === -1 ? letters : letters.slice(0, end);
}

function widthOfOne(grapheme: string): number {
  if (WIDE.test(grapheme)) return 2;
  return NO_WIDTH.test(grapheme) ? 0 : 1;
}

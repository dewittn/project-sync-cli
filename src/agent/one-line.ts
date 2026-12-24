const MAX_LENGTH = 120;
const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;
const GAPS = /[\s\p{Cc}]+/gu;

export function toOneLine(text: string): string {
  return text.replace(GAPS, " ").trim();
}

export function splitLines(text: string): string[] {
  return text.split(LINE_BREAK);
}

export function inQuotes(text: string): string {
  return `"${text.replace(/["\\]/g, "\\$&")}"`;
}

export function firstLine(text: string): string {
  const line = splitLines(text).map(toOneLine).find(Boolean) ?? "";
  const letters = Array.from(line);
  if (letters.length <= MAX_LENGTH) return line;
  return `${letters
    .slice(0, MAX_LENGTH - 1)
    .join("")
    .trimEnd()}…`;
}

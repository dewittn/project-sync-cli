import type { Key } from "./keys.ts";
import { splitGraphemes, toSafeText } from "./text-width.ts";

export type Line = { before: string; after: string };

export const EMPTY_LINE: Line = { before: "", after: "" };

export function editLine(line: Line, key: Key): Line {
  const { before, after } = line;
  const all = before + after;
  switch (key.isCtrl ? `ctrl ${key.name}` : key.name) {
    case "left": {
      const last = splitGraphemes(before).at(-1) ?? "";
      return { before: withoutEnd(before, last), after: last + after };
    }
    case "right": {
      const [first = ""] = splitGraphemes(after);
      return { before: before + first, after: after.slice(first.length) };
    }
    case "home":
    case "ctrl a":
      return { before: "", after: all };
    case "end":
    case "ctrl e":
      return { before: all, after: "" };
    case "ctrl u":
      return { before: "", after };
    case "ctrl w":
      return { before: before.replace(/\S+\s*$/, ""), after };
    case "backspace": {
      const last = splitGraphemes(before).at(-1) ?? "";
      return { before: withoutEnd(before, last), after };
    }
    case "delete": {
      const [first = ""] = splitGraphemes(after);
      return { before, after: after.slice(first.length) };
    }
  }
  if (key.isCtrl) return line;
  const typed = toSafeText(key.text.replace(/[\r\n]/g, " "));
  return { before: before + typed, after };
}

function withoutEnd(text: string, end: string): string {
  return text.slice(0, text.length - end.length);
}

import { splitLines } from "../agent/one-line.ts";

export type Line = { text: string; mark: "same" | "old" | "new" };

const MAX_COMPARED = 400;
const WORDS_WEIGHT = MAX_COMPARED + 1;

export function compareLines(now: string, then: string): Line[] {
  const [old, next] = [allLinesOf(now), allLinesOf(then)];
  return showSpacing(withoutEmpty(align(old, next)));
}

export function losesLines(now: string, then: string): boolean {
  return compareLines(now, then).some((line) => line.mark === "old");
}

export function linesOf(text: string): string[] {
  return splitLines(text).filter((line) => !isEmpty(line));
}

function align(old: string[], next: string[]): Line[] {
  if (Math.max(old.length, next.length) > MAX_COMPARED)
    return [...mark(old, "old"), ...mark(next, "new")];
  const shared = weighShared(old, next);
  const lines: Line[] = [];
  let [a, b] = [0, 0];
  while (a < old.length && b < next.length) {
    if (isSameLine(old[a]!, next[b]!)) {
      lines.push({ text: next[b]!, mark: "same" });
      a++;
      b++;
    } else if (shared[a + 1]![b]! >= shared[a]![b + 1]!)
      lines.push({ text: old[a++]!, mark: "old" });
    else lines.push({ text: next[b++]!, mark: "new" });
  }
  return [
    ...lines,
    ...mark(old.slice(a), "old"),
    ...mark(next.slice(b), "new"),
  ];
}

function allLinesOf(text: string): string[] {
  const lines = splitLines(text);
  const start = lines.findIndex((line) => !isEmpty(line));
  const end = lines.findLastIndex((line) => !isEmpty(line));
  return start === -1 ? [] : lines.slice(start, end + 1);
}

function withoutEmpty(lines: Line[]): Line[] {
  const isShown = (line: Line, index: number) => {
    if (!isEmpty(line.text)) return true;
    if (line.mark === "same") return false;
    const before = lines.slice(0, index).findLast(({ text }) => !isEmpty(text));
    const after = lines.slice(index).find(({ text }) => !isEmpty(text));
    return before?.mark !== line.mark && after?.mark !== line.mark;
  };
  return lines.flatMap((line, index) => {
    if (!isShown(line, index)) return [];
    return isEmpty(line.text) ? { ...line, text: "" } : line;
  });
}

function showSpacing(lines: Line[]): Line[] {
  const wordsOf = (as: Line["mark"]) =>
    new Set(
      lines.flatMap(({ text, mark: one }) =>
        one === as && text ? [text.trim().normalize("NFC")] : [],
      ),
    );
  const others = { old: wordsOf("new"), new: wordsOf("old") };
  return lines.map((line) => {
    const { text, mark: as } = line;
    if (as === "same" || !others[as].has(text.trim().normalize("NFC")))
      return line;
    const shown = text
      .replaceAll("\t", "→ ")
      .replace(/ +$/, (spaces) => "·".repeat(spaces.length));
    return { text: shown, mark: as };
  });
}

function isEmpty(line: string): boolean {
  return line.trim() === "";
}

function isSameLine(one: string, other: string): boolean {
  if (isEmpty(one)) return isEmpty(other);
  return one.normalize("NFC") === other.normalize("NFC");
}

function mark(lines: string[], as: Line["mark"]): Line[] {
  return lines.map((text) => ({ text, mark: as }));
}

function weighShared(old: string[], next: string[]): number[][] {
  const sums = Array.from({ length: old.length + 1 }, () =>
    Array.from({ length: next.length + 1 }, () => 0),
  );
  for (let a = old.length - 1; a >= 0; a--)
    for (let b = next.length - 1; b >= 0; b--)
      sums[a]![b] = isSameLine(old[a]!, next[b]!)
        ? sums[a + 1]![b + 1]! + (isEmpty(old[a]!) ? 1 : WORDS_WEIGHT)
        : Math.max(sums[a + 1]![b]!, sums[a]![b + 1]!);
  return sums;
}

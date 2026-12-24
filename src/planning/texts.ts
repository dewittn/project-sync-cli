import type { Texts } from "./plan.ts";

export type AgreedText = { text: string; why: string; isMerged: boolean };

const BETWEEN_MERGED = "\n\n";
const RULE_LINE = /^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gmu;
const LINE_MARKS = /^[ \t]*((?:[-*+•>]|#{1,6})[ \t]+)+/gmu;
const OPEN_BOX = /\[[ \t]*\]/gu;
const CHECKED_BOX = /\[[xX]\]/gu;
const STRONG_AROUND = /^(\*\*|__|~~)+|(\*\*|__|~~)+$/gu;
const PUNCTUATION_BEFORE = /^(~~|[\p{Ps}\p{Pi}\p{Pf}"'`*_¿¡])+/u;
const PUNCTUATION_AFTER =
  /(~~|[\p{Pe}\p{Pi}\p{Pf}"'`*_.,;:!?…。、，！？；：])+$/u;
const ENDS_BEFORE = /(^|\s)[([{"'“‘«¿¡]*$/;
const STARTS_AFTER = /^[)\]}"'”’».,;:!?…]*(\s|$)/;
const ENDS_WITH_UNSPACED_MARK = /[。！？；、「」『』（）]$/;
const STARTS_WITH_UNSPACED_MARK = /^[。！？；、「」『』（）]/;

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replaceAll("ς", "σ")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
}

export function cleanText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

export function isSameText(a: string, b: string): boolean {
  return toComparable(a) === toComparable(b);
}

export function haveSameWords(a: string, b: string): boolean {
  const [one, other] = [wordsOf(a), wordsOf(b)];
  if (one.length === 0) return isSameText(a, b);
  return (
    one.length === other.length &&
    one.every((word, index) => word === other[index])
  );
}

export function agreeOnText(
  { note, goal }: Texts,
  last?: Texts,
): AgreedText | null {
  const isNoteUnchanged = last !== undefined && isSameText(note, last.note);
  const isGoalUnchanged = last !== undefined && isSameText(goal, last.goal);
  const hadSameWords =
    last !== undefined && haveSameWords(last.note, last.goal);
  const use = (text: string, why: string): AgreedText => ({
    text: cleanText(text),
    why,
    isMerged: false,
  });

  if (isSameText(note, goal)) return use(goal, "Both hold the same text.");
  if (isNoteUnchanged && isGoalUnchanged) return null;
  if (!cleanText(note))
    return use(goal, "The note is empty, so it is filled with the Goal.");
  if (!cleanText(goal))
    return use(note, "The Goal is empty, so it is filled with the note.");
  if (hadSameWords && isGoalUnchanged)
    return use(note, "Only the note was edited since the last sync.");
  if (hadSameWords && isNoteUnchanged)
    return use(goal, "Only the Goal was edited since the last sync.");
  if (containsWhole(note, goal))
    return use(note, "The note already contains the Goal.");
  if (containsWhole(goal, note))
    return use(goal, "The Goal already contains the note.");
  if (haveSameWords(note, goal))
    return use(
      cleanText(goal).length > cleanText(note).length ? goal : note,
      "The two differ only in formatting, so the longer one is used.",
    );
  return {
    text: cleanText(note) + BETWEEN_MERGED + cleanText(goal),
    why: "The note and the Goal hold different text, so they are merged, the note first.",
    isMerged: true,
  };
}

function containsWhole(longer: string, shorter: string): boolean {
  const [text, part] = [toComparable(longer), toComparable(shorter)];
  let start = text.indexOf(part);
  while (start !== -1) {
    const before = text.slice(0, start);
    const after = text.slice(start + part.length);
    const startsWhole = ENDS_BEFORE.test(before) || isSplitByMark(before, part);
    const endsWhole = STARTS_AFTER.test(after) || isSplitByMark(part, after);
    if (startsWhole && endsWhole) return true;
    start = text.indexOf(part, start + 1);
  }
  return false;
}

function isSplitByMark(left: string, right: string): boolean {
  return (
    ENDS_WITH_UNSPACED_MARK.test(left) || STARTS_WITH_UNSPACED_MARK.test(right)
  );
}

function wordsOf(text: string): string[] {
  return toComparable(text)
    .replace(RULE_LINE, "")
    .replace(LINE_MARKS, "")
    .replace(OPEN_BOX, " ☐ ")
    .replace(CHECKED_BOX, " ☑ ")
    .split(/\s+/)
    .map(withoutPunctuationAround)
    .filter((word) => word !== "");
}

function withoutPunctuationAround(word: string): string {
  if (/\p{N}/u.test(word)) return word.replace(STRONG_AROUND, "");
  return word.replace(PUNCTUATION_BEFORE, "").replace(PUNCTUATION_AFTER, "");
}

function toComparable(text: string): string {
  return cleanText(text).normalize("NFC");
}

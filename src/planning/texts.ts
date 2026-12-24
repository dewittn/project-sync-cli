export type AgreedText = { text: string; why: string; isMerged: boolean };

const BETWEEN_MERGED = "\n\n";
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

export function agreeOnText(
  note: string,
  goal: string,
  lastSynced?: string,
): AgreedText {
  const wasSynced = (text: string) =>
    lastSynced !== undefined && isSameText(text, lastSynced);
  const use = (text: string, why: string): AgreedText => ({
    text: cleanText(text),
    why,
    isMerged: false,
  });

  if (isSameText(note, goal)) return use(goal, "Both hold the same text.");
  if (!cleanText(note))
    return use(goal, "The note is empty, so it is filled with the Goal.");
  if (!cleanText(goal))
    return use(note, "The Goal is empty, so it is filled with the note.");
  if (wasSynced(goal))
    return use(note, "Only the note was edited since the last sync.");
  if (wasSynced(note))
    return use(goal, "Only the Goal was edited since the last sync.");
  if (containsWhole(note, goal))
    return use(note, "The note already contains the Goal.");
  if (containsWhole(goal, note))
    return use(goal, "The Goal already contains the note.");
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

function toComparable(text: string): string {
  return cleanText(text).normalize("NFC");
}

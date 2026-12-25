const AROUND = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const HAS_NUMBER = /\p{N}/u;
const IS_ADDRESS = /:\/\/|@|^www\./i;
const IS_NAME = /^\p{Lu}/u;
const ENDS_SENTENCE = /[.!?:…]["”»)]*$/;
const BROKEN_LINE = String.raw`\n`;

export function findMissing(before: string, after: string): string[] {
  const kept = new Set(wordsOf(after).map(({ word }) => word.toLowerCase()));
  const facts = wordsOf(before)
    .filter(
      ({ word, isFirst }) =>
        HAS_NUMBER.test(word) ||
        IS_ADDRESS.test(word) ||
        (IS_NAME.test(word) && !isFirst),
    )
    .map(({ word }) => word)
    .filter((word) => !kept.has(word.toLowerCase()));
  return [...new Set(facts)];
}

export function hasBrokenLines(text: string): boolean {
  return text.includes(BROKEN_LINE);
}

function wordsOf(text: string): { word: string; isFirst: boolean }[] {
  return text.split("\n").flatMap((line) => {
    let isFirst = true;
    return line.split(/\s+/).flatMap((part) => {
      const word = part.replace(AROUND, "");
      if (!word) return [];
      const read = { word, isFirst };
      isFirst = ENDS_SENTENCE.test(part);
      return [read];
    });
  });
}

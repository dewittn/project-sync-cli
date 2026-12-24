import { compareText } from "./order.ts";
import { type ReadTitle, readTitle, SHORT_WORD, type Word } from "./titles.ts";
import { countEdits, type Letters } from "./edits.ts";

export type Similarity = { score: number; reason: string };

type Match = { a: number; b: number; likeness: number };

const SAME_LETTERS = 0.98;
const SAME_WORDS_OTHER_ORDER = 0.95;
const NUMBERS_DIFFER = 0.3;
const CONTAINED = 0.8;
const MIN_WORDS_CONTAINED = 2;
const MIN_WEIGHT_CONTAINED = 6;
const MIN_LIKENESS = 0.75;
const RELATED = 0.75;
const MIN_SHARED_START = 4;
const MAX_ENDING = 2;

export function scoreSimilarity(one: string, other: string): Similarity {
  return compareTitles(readTitle(one), readTitle(other));
}

export function compareTitles(one: ReadTitle, other: ReadTitle): Similarity {
  if (one.normalized === other.normalized)
    return { score: 1, reason: "the same title" };
  if (one.joined === other.joined)
    return {
      score: SAME_LETTERS,
      reason: "the same letters, spaced or signed differently",
    };

  const [first, second] =
    compareText(one.folded, other.folded) > 0 ? [other, one] : [one, other];
  const likeness = pickHigher(
    compareWords(first, second),
    compareLetters(first.letters, second.letters),
  );
  const numbers = findChangedNumbers(first, second);
  if (!numbers) return { ...likeness, score: round(likeness.score) };
  return {
    score: round(likeness.score * NUMBERS_DIFFER),
    reason: `${likeness.reason}, but the numbers differ (${numbers})`,
  };
}

function pickHigher(one: Similarity, other: Similarity): Similarity {
  return other.score > one.score ? other : one;
}

function compareWords(one: ReadTitle, other: ReadTitle): Similarity {
  const [a, b] = [one.words, other.words];
  const matches = pairWords(a, b);
  const isReordered =
    a.length === b.length &&
    matches.length === a.length &&
    matches.every(({ likeness }) => likeness === 1);
  if (isReordered)
    return {
      score: SAME_WORDS_OTHER_ORDER,
      reason: "the same words in another order",
    };
  return {
    score: scoreMatches(one, other, matches),
    reason: describeMatches(a, b, matches),
  };
}

function compareLetters(a: Letters, b: Letters): Similarity {
  return { score: likenessOfLetters(a, b), reason: "nearly the same letters" };
}

function likenessOfLetters(a: Letters, b: Letters): number {
  const length = Math.max(a.inOrder.length, b.inOrder.length);
  const edits = countEdits(a, b, Math.floor(length * (1 - MIN_LIKENESS)));
  return edits === null ? 0 : 1 - edits / length;
}

function pairWords(a: Word[], b: Word[]): Match[] {
  const possible: Match[] = [];
  for (const [i, word] of a.entries())
    for (const [j, other] of b.entries()) {
      const likeness = likenessOf(word, other);
      if (likeness > 0) possible.push({ a: i, b: j, likeness });
    }
  possible.sort((x, y) => y.likeness - x.likeness || x.a - y.a || x.b - y.b);
  const matches: Match[] = [];
  for (const pair of possible)
    if (!matches.some((match) => match.a === pair.a || match.b === pair.b))
      matches.push(pair);
  return matches;
}

function likenessOf(one: Word, other: Word): number {
  if (one.text === other.text) return 1;
  if (one.number !== null || other.number !== null)
    return isSameNumber(one.number ?? one.text, other.number ?? other.text)
      ? 1
      : 0;
  if (one.isUnspaced || other.isUnspaced) return 0;
  const [a, b] = [one.letters.inOrder, other.letters.inOrder];
  const related = isRelated(a, b) ? RELATED : 0;
  if (Math.min(a.length, b.length) <= SHORT_WORD) return related;
  return likenessOfLetters(one.letters, other.letters) || related;
}

function isRelated(a: number[], b: number[]): boolean {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let shared = 0;
  while (shared < short.length && short[shared] === long[shared]) shared++;
  const isWithEnding =
    shared === short.length &&
    short.length >= SHORT_WORD &&
    long.length - short.length <= MAX_ENDING;
  return (
    isWithEnding || (shared >= MIN_SHARED_START && shared * 2 >= long.length)
  );
}

function scoreMatches(
  { words: a, weight: weightA }: ReadTitle,
  { words: b, weight: weightB }: ReadTitle,
  matches: Match[],
): number {
  let [sharedA, sharedB] = [0, 0];
  for (const match of matches) {
    sharedA += match.likeness * a[match.a]!.weight;
    sharedB += match.likeness * b[match.b]!.weight;
  }
  const shared = (sharedA + sharedB) / (weightA + weightB);
  const smaller = weightA < weightB ? sharedA / weightA : sharedB / weightB;
  const isWhole = matches.length === Math.min(a.length, b.length);
  const isSubstantial =
    matches.length >= MIN_WORDS_CONTAINED &&
    Math.min(sharedA, sharedB) >= MIN_WEIGHT_CONTAINED;
  return isWhole || isSubstantial
    ? Math.max(shared, CONTAINED * smaller)
    : shared;
}

function findChangedNumbers(
  { numberReadings: one }: ReadTitle,
  { numberReadings: other }: ReadTitle,
): string | undefined {
  const changed = compareNumbers(one[0]!, other[0]!);
  if (!changed) return undefined;
  const isSameOtherwise = one.some((a) =>
    other.some((b) => !compareNumbers(a, b)),
  );
  return isSameOtherwise ? undefined : changed;
}

function compareNumbers(a: string[], b: string[]): string | undefined {
  const without = (numbers: string[], others: string[]) =>
    numbers.filter((one) => !others.some((other) => isSameNumber(one, other)));
  const [onlyA, onlyB] = [without(a, b), without(b, a)];
  if (!onlyA.length || !onlyB.length) return undefined;
  return `${onlyA.join(", ")} and ${onlyB.join(", ")}`;
}

function isSameNumber(one: string, other: string): boolean {
  if (one === other) return true;
  const [short, long] = one.length < other.length ? [one, other] : [other, one];
  return /^\d\d$/.test(short) && [`19${short}`, `20${short}`].includes(long);
}

function describeMatches(a: Word[], b: Word[], matches: Match[]): string {
  const most = Math.max(a.length, b.length);
  const isSplit = [...a, ...b].some(({ isUnspaced }) => isUnspaced);
  const nearly = matches.filter(({ likeness }) => likeness < 1).length;
  const counted = `${matches.length} of ${most} ${isSplit ? "parts" : "words"} match`;
  return nearly ? `${counted}, ${nearly} of them nearly` : counted;
}

function round(score: number): number {
  return Math.round(score * 100) / 100;
}

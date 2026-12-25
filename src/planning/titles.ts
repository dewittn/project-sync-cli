import { type Letters, readLetters } from "./edits.ts";
import { normalizeTitle } from "./texts.ts";

export type Word = {
  text: string;
  letters: Letters;
  weight: number;
  isUnspaced: boolean;
  number: string | null;
};

export type ReadTitle = {
  normalized: string;
  folded: string;
  letters: Letters;
  joined: string;
  words: Word[];
  weight: number;
  numberReadings: string[][];
};

export const SHORT_WORD = 3;

const UNSPACED_WEIGHT = 2;
const LATIN_ACCENTS = /[\u0300-\u036f]/g;
const APOSTROPHES = /['’]/g;
const WORDS = /[\p{L}\p{M}\p{N}]+/gu;
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;
const DIGITS = /\p{Nd}+/gu;
const GROUPED_DIGITS = /(?<=\d)[,. ](?=\d{3}(?!\d))/g;
const THOUSANDS = /(\d+)k(?![\p{L}\p{N}])/gu;

export function readTitle(title: string): ReadTitle {
  const folded = fold(title);
  const joined = folded.match(WORDS)?.join("") ?? folded;
  const words = splitWords(folded).map(readWord);
  const ungrouped = folded.replace(GROUPED_DIGITS, "");
  return {
    normalized: normalizeTitle(title),
    folded,
    letters: readLetters(joined),
    joined,
    words,
    weight: words.reduce((sum, word) => sum + word.weight, 0),
    numberReadings: [folded, ungrouped, spellOut(ungrouped)].map(readNumbers),
  };
}

export function lettersIn({ joined, normalized }: ReadTitle): string {
  return joined || normalized;
}

function fold(title: string): string {
  return normalizeTitle(title)
    .normalize("NFKD")
    .replace(LATIN_ACCENTS, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(APOSTROPHES, "");
}

function splitWords(folded: string): string[] {
  const words = folded
    .replace(GROUPED_DIGITS, (sign) => (sign === " " ? sign : ""))
    .replace(UNSPACED, (run) => ` ${toPairs(run).join(" ")} `)
    .match(WORDS);
  return words ? [...words] : [folded];
}

function toPairs(run: string): string[] {
  const letters = [...run];
  if (letters.length < 2) return letters;
  return letters.slice(1).map((letter, index) => letters[index]! + letter);
}

function readWord(text: string): Word {
  const letters = readLetters(text);
  const { length } = letters.inOrder;
  const isUnspaced = text.match(UNSPACED) !== null;
  const spacedWeight = length <= SHORT_WORD ? 1 : length;
  return {
    text,
    letters,
    weight: isUnspaced ? UNSPACED_WEIGHT : spacedWeight,
    isUnspaced,
    number: text.match(DIGITS) ? spellOut(text) : null,
  };
}

function spellOut(title: string): string {
  return title.replace(THOUSANDS, "$1000");
}

function readNumbers(title: string): string[] {
  const numbers = title.match(DIGITS) ?? [];
  return [...new Set(numbers.map((one) => one.replace(/^0+(?=.)/, "")))];
}

import { expect, test } from "bun:test";
import { DEFAULT_SIMILARITY_THRESHOLD } from "../settings/settings.ts";
import { scoreSimilarity } from "./similarity.ts";

type Case = [kind: string, one: string, other: string, score: number];

const SIMILAR: Case[] = [
  ["missing space", "Build a bird house", "Build a birdhouse", 0.98],
  ["missing space", "Homepage refresh", "Home page refresh", 0.98],
  ["hyphen", "To-do app", "Todo app", 0.98],
  ["written number", "Write 1,000 words a day", "Write 1000 words a day", 0.98],
  ["written number", "Write 1 000 words daily", "Write 1000 words a day", 0.84],
  ["written number", "Run 10k", "Run 10,000 metres", 0.8],
  ["written year", "Trip to Lisbon '26", "Trip to Lisbon 2026", 0.95],
  ["related word", "Bathroom renovation", "Renovate bathroom", 0.87],
  ["abbreviation", "Christmas party", "Xmas party", 0.43],
  ["word added", "Update CV", "CV", 0.8],
  ["word added", "Build a birdhouse", "Build a cedar birdhouse", 0.86],
  ["word added", "Garden shed", "Garden shed roof", 0.83],
  ["word added", "Garden", "Rebuild the garden shed wall", 0.8],
  [
    "short title in a long one",
    "Kite festival",
    "Plan the kite festival with the neighbours",
    0.8,
  ],
  ["word replaced", "Lantern parade costumes", "Lantern parade music", 0.67],
  ["word replaced", "Sort the seed box", "Label the seed box", 0.57],
  ["word replaced", "Repair the roof", "Fix roof leak", 0.4],
  ["word replaced", "Learn Spanish", "Learn German", 0.43],
  ["reordered", "Paint the garden gate", "The garden gate, paint", 0.95],
  ["year added", "Taxes", "Taxes 2026", 0.8],
  ["number added", "10 boards", "10 boards, 3 nails", 0.8],
  ["same number", "Chapter 02", "Chapter 2", 0.89],
  ["typo", "Lighthouse field guide", "Lighthouse feild guide", 0.95],
  ["typo", "Birdhouse", "Birdhuose", 0.89],
  ["shared prefix", "Write a poem about tea", "Write a poem about rain", 0.86],
  ["roman numbers", "Guide, volume II", "Guide, volume III", 0.93],
  ["very short", "Tea", "Tea set", 0.8],
  ["very short", "Tax", "Taxes", 0.75],
  ["only signs differ", "C++", "C#", 0.98],
  ["accents", "Café déménagement", "Cafe demenagement", 0.98],
  ["Cyrillic typo", "Сад и огород", "Сад и огорот", 0.9],
  ["Korean", "제주도 여행 계획", "제주도 여행", 0.8],
  ["Chinese", "学习日语", "学习日语口语", 0.8],
  ["Chinese", "学习日语", "学习德语", 0.75],
  ["Thai", "ปลูกผักสวนครัว", "ปลูกผักสวนครัวหลังบ้าน", 0.8],
  ["Arabic", "تعلم العزف", "تعلم الرسم", 0.44],
];

const DIFFERENT: Case[] = [
  ["number changed", "Round 2", "Round 3", 0.25],
  ["number changed", "Pottery course round 2", "Pottery course round 3", 0.28],
  ["number changed", "Write 1,000 words", "Write 2,000 words", 0.28],
  ["year changed", "Taxes 2025", "Taxes 2026", 0.27],
  ["year changed", "Taxes '25", "Taxes 2026", 0.2],
  ["season changed", "Season 2025/26", "Season 2026/27", 0.25],
  ["number in a word", "Album v2", "Album v3", 0.26],
  ["shared prefix", "Plan the kite festival", "Plan the garden party", 0.3],
  ["very short", "Gym", "Gum", 0],
  ["very short", "A", "B", 0],
  ["short words shared", "Fix the roof", "Fix the sink", 0.33],
  ["emoji", "🎸", "🎹", 0],
  ["Russian", "Написать книгу", "Прочитать книгу", 0.37],
  ["nothing shared", "Learn chess", "Tune a piano", 0],
];

test.each(SIMILAR)("%s: %p and %p are similar", (_, one, other, score) => {
  expect(scoreSimilarity(one, other).score).toBe(score);
  expect(score).toBeGreaterThanOrEqual(DEFAULT_SIMILARITY_THRESHOLD);
});

test.each(DIFFERENT)("%s: %p and %p are different", (_, one, other, score) => {
  expect(scoreSimilarity(one, other).score).toBe(score);
  expect(score).toBeLessThan(DEFAULT_SIMILARITY_THRESHOLD);
});

test("the score and its reason are the same both ways", () => {
  for (const [, one, other] of [...SIMILAR, ...DIFFERENT])
    expect(scoreSimilarity(one, other)).toEqual(scoreSimilarity(other, one));
});

test.each([
  ["Round 2", "round  2", "the same title"],
  ["C++", "C#", "the same letters, spaced or signed differently"],
  ["Chapter 02", "Chapter 2", "nearly the same letters"],
  ["Paint the gate", "The gate: paint", "the same words in another order"],
  ["Garden shed", "Garden shed roof", "2 of 3 words match"],
  ["Garden shed", "Garden shde", "2 of 2 words match, 1 of them nearly"],
  ["学习日语", "学习德语", "nearly the same letters"],
  [
    "Round 2",
    "Round 3",
    "1 of 2 words match, but the numbers differ (2 and 3)",
  ],
])("%p and %p: the reason is %p", (one, other, reason) => {
  expect(scoreSimilarity(one, other).reason).toBe(reason);
});

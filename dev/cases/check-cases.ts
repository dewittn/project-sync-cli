import { readFile } from "node:fs/promises";
import { DEFAULT_SIMILARITY_THRESHOLD } from "../../src/settings/settings.ts";
import { MATCHING_CASES_FILE } from "../paths.ts";
import { checkCases, parseCases, renderResults } from "./cases.ts";

const [, , file = MATCHING_CASES_FILE, threshold] = process.argv;

try {
  const similarityThreshold = readThreshold(threshold);
  const cases = parseCases(await readFile(file, "utf8"));
  const results = checkCases(cases, similarityThreshold);
  console.log(renderResults(results, similarityThreshold));
  if (results.some(({ outcome }) => outcome === "contradicts"))
    process.exitCode = 1;
} catch (error) {
  console.error(
    `The cases in ${file} were not checked: ${(error as Error).message}`,
  );
  process.exitCode = 2;
}

function readThreshold(text?: string): number {
  if (text === undefined) return DEFAULT_SIMILARITY_THRESHOLD;
  const value = Number(text);
  if (value > 0 && value <= 1) return value;
  throw new Error("The threshold is not a number above 0 and up to 1.");
}

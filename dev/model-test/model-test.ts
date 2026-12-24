import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { Failure } from "../../src/failure.ts";
import { type MatchingCase, parseCases } from "../cases/cases.ts";
import { REPO_ROOT } from "../paths.ts";
import { type CaseSet, prepareCases } from "./asked-cases.ts";
import {
  askQuestion,
  listQuestions,
  loadExchange,
  type Question,
  type Rules,
  type SavedExchange,
  saveExchange,
  writeWhole,
} from "./exchanges.ts";
import { ModelClient } from "./model-client.ts";
import {
  renderReport,
  type ReportInput,
  summarizeWrongLinks,
} from "./report.ts";
import { toResult } from "./results.ts";
import type { ModelSettings } from "./settings.ts";

export type ModelTest = {
  settings: ModelSettings;
  casesFiles: { path: string; isOptional?: boolean }[];
  rulesFiles: string[];
  maxCases: number;
  folder: string;
  print: (line: string) => void;
};

type Saved = Map<string, SavedExchange>;

export const FRAME_FILE = join(import.meta.dir, "frame.md");

export async function runModelTest(test: ModelTest): Promise<void> {
  const { settings, folder, print } = test;
  const rules = await readRules(test.rulesFiles);
  const set = prepareCases(await readCases(test.casesFiles));
  const frame = await readFile(FRAME_FILE, "utf8");
  const questions = listQuestions(set.asked, rules, frame, settings.model);
  if (!questions.length)
    throw new Failure("No case raises an issue, so there is nothing to ask.");
  const saved: Saved = new Map();
  for (const { file } of questions) {
    const exchange = await loadExchange(join(folder, "exchanges", file));
    if (exchange) saved.set(file, exchange);
  }

  const made = {
    at: new Date(),
    rules,
    caseFiles: test.casesFiles
      .filter(({ path, isOptional }) => !isOptional || existsSync(path))
      .map(({ path }) => nameFile(path)),
  };
  const path = join(folder, "report.md");
  const report = () => toReportInput(questions, saved, set, made);
  try {
    const first = new Set(set.asked.slice(0, test.maxCases));
    const wanted = questions.filter(
      (one) => one.kind === "rules alone" || first.has(one.asked),
    );
    await askMissing(test, wanted, saved);
  } finally {
    if (saved.size) await writeWhole(path, renderReport(report()));
  }
  for (const line of summarizeWrongLinks(report())) print(line);
  print(`Report: ${path}`);
}

async function askMissing(
  { settings, folder, print }: ModelTest,
  questions: Question[],
  saved: Saved,
): Promise<void> {
  const missing = questions.filter(({ file }) => !saved.has(file));
  if (!missing.length) return;
  const client = new ModelClient(settings);
  await client.checkServed();
  const started = performance.now();
  for (const [index, question] of missing.entries()) {
    const path = join(folder, "exchanges", question.file);
    const exchange =
      (await loadExchange(path)) ??
      (await saveExchange(path, await askQuestion(client, question)));
    saved.set(question.file, exchange);
    const minutes = (performance.now() - started) / 60_000;
    const remaining = missing.length - index - 1;
    const left = (minutes / (index + 1)) * remaining;
    print(
      `${questions.length - remaining} of ${questions.length}, ${exchange.seconds} s, about ${Math.ceil(left)} min left`,
    );
  }
}

function toReportInput(
  questions: Question[],
  saved: Saved,
  set: CaseSet,
  made: ReportInput["made"],
): ReportInput {
  const rules = made.rules.map(({ label }) => label);
  const input: ReportInput = { set, rules, results: [], alone: [], made };
  for (const question of questions) {
    const exchange = saved.get(question.file);
    if (!exchange) continue;
    if (question.kind === "case")
      input.results.push(toResult(question, exchange));
    else
      input.alone.push({
        rules: question.rules.label,
        format: question.format,
        tokens: exchange.answer.promptTokens,
      });
  }
  return input;
}

async function readCases(
  files: ModelTest["casesFiles"],
): Promise<MatchingCase[]> {
  const read = files.map(async ({ path, isOptional }) => {
    const text = await readInput(path, isOptional);
    if (text === undefined) return [];
    try {
      return parseCases(text);
    } catch (error) {
      throw new Failure(
        `The cases in ${path} can't be used: ${(error as Error).message}`,
      );
    }
  });
  return (await Promise.all(read)).flat();
}

async function readRules(files: string[]): Promise<Rules[]> {
  const rules: Rules[] = [];
  for (const file of files) {
    const text = (await readInput(file))!;
    if (!text.trim()) throw new Failure(`The rules in ${file} are empty.`);
    const label = nameFile(file);
    const twin = rules.find((one) => one.text.trim() === text.trim());
    if (twin)
      throw new Failure(`${label} holds the same rules as ${twin.label}.`);
    rules.push({ label, text });
  }
  return rules;
}

export function nameFile(file: string): string {
  const path = resolve(file);
  const inRepo = relative(REPO_ROOT, path);
  return inRepo.startsWith("..") ? path : inRepo;
}

async function readInput(
  path: string,
  isOptional = false,
): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isOptional && (error as { code?: string }).code === "ENOENT")
      return undefined;
    throw new Failure(`The file ${path} can't be read.`);
  }
}

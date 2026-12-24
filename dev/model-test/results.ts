import type { ReplyFormat } from "../../src/agent/render-reply.ts";
import type { AskedCase } from "./asked-cases.ts";
import type { Question, SavedExchange } from "./exchanges.ts";
import { type ReadAnswer, readAnswer } from "./read-answer.ts";
import {
  describeChoice,
  findWrongLinks,
  isSameChoice,
  makesDuplicate,
  type Outcome,
  score,
  toChoice,
} from "./scoring.ts";

export type Result = {
  asked: AskedCase;
  rules: string;
  format: ReplyFormat;
  run: number;
  file: string;
  exchange: SavedExchange;
  read: ReadAnswer;
  outcome: Outcome;
  isDuplicate: boolean;
  wrongLinks: string[];
};

export type RulesAlone = {
  rules: string;
  format: ReplyFormat;
  tokens: number | null;
};

export function toResult(
  { asked, rules, format, run, file }: Question & { kind: "case" },
  exchange: SavedExchange,
): Result {
  const read = readAnswer(exchange.answer, asked.offered);
  const { answer } = asked.source;
  return {
    asked,
    rules: rules.label,
    format,
    run,
    file,
    exchange,
    read,
    outcome: score(read, answer),
    isDuplicate: makesDuplicate(read, answer),
    wrongLinks: findWrongLinks(exchange.answer, read, answer),
  };
}

export function describeRead(read: ReadAnswer): string {
  return read.kind === "invalid" ? "invalid" : describeChoice(read.command);
}

export function isAnswerOffered({ offered, source }: AskedCase): boolean {
  const wanted = toChoice(source.answer);
  return offered.some((command) => isSameChoice(command, wanted));
}

export function groupRuns(results: Result[]): Result[][] {
  const groups = Map.groupBy(results, ({ asked, rules, format }) =>
    JSON.stringify([asked.name, rules, format]),
  );
  return [...groups.values()].map((runs) =>
    runs.toSorted((a, b) => a.run - b.run),
  );
}

export function isUnstable(runs: Result[]): boolean {
  return new Set(runs.map(({ read }) => describeRead(read))).size > 1;
}

export function averageIssueTokens(
  results: Result[],
  alone: RulesAlone[],
): { cases: number; markdown: number; json: number } | null {
  const perCase = [...Map.groupBy(results, ({ asked }) => asked.name).values()]
    .map((ofCase) => ({
      markdown: issueTokens(ofCase, alone, "markdown"),
      json: issueTokens(ofCase, alone, "json"),
    }))
    .filter(
      (one): one is { markdown: number; json: number } =>
        one.markdown !== null && one.json !== null,
    );
  if (!perCase.length) return null;
  return {
    cases: perCase.length,
    markdown: average(perCase.map(({ markdown }) => markdown))!,
    json: average(perCase.map(({ json }) => json))!,
  };
}

export function average(values: (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  if (!known.length) return null;
  return known.reduce((sum, value) => sum + value, 0) / known.length;
}

function issueTokens(
  results: Result[],
  alone: RulesAlone[],
  format: ReplyFormat,
): number | null {
  const counted = results.find(
    (one) => one.format === format && one.exchange.answer.promptTokens !== null,
  );
  const rules = alone.find(
    (one) => one.format === format && one.rules === counted?.rules,
  );
  if (!counted || !rules || rules.tokens === null) return null;
  return counted.exchange.answer.promptTokens! - rules.tokens;
}

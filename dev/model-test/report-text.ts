import { firstLine, toOneLine } from "../../src/agent/one-line.ts";
import type { Answer } from "../cases/cases.ts";
import type { AskedCase } from "./asked-cases.ts";
import { answerText, otherParts } from "./find-links.ts";
import type { Result } from "./results.ts";
import { type Choice, describeChoice, OUTCOMES, toChoice } from "./scoring.ts";

export const COUNTED: [string, (one: Result) => boolean][] = [
  ...OUTCOMES.map((name): [string, (one: Result) => boolean] => [
    name,
    ({ outcome }) => outcome === name,
  ]),
  ["any wrong link", ({ wrongLinks }) => wrongLinks.length > 0],
];

export function table(head: string[], rows: string[][]): string[] {
  const line = (cells: string[]) =>
    `| ${cells.map((cell) => cell.replaceAll("|", "\\|").replace(/\s+/g, " ")).join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)];
}

export function outcomeTable(
  head: string[],
  rows: { cells: string[]; results: Result[] }[],
): string[] {
  return table(
    [...head, "Exchanges", ...COUNTED.map(([name]) => capitalize(name))],
    rows
      .filter(({ results }) => results.length)
      .map(({ cells, results }) => [
        ...cells,
        String(results.length),
        ...COUNTED.map(([, isIn]) => share(results, isIn)),
      ]),
  );
}

export function share(
  results: Result[],
  isIn: (one: Result) => boolean,
): string {
  const count = results.filter(isIn).length;
  if (!results.length) return "-";
  return `${count} (${Math.round((count / results.length) * 100)}%)`;
}

export function describeOwn(answer: Answer, asked: AskedCase): string {
  return answer.choice === "ask"
    ? "defer, because a person has to decide"
    : nameChoice(toChoice(answer), asked);
}

export function describeProject({ view }: AskedCase): string {
  const { title, area, note } = view.project!;
  return [
    `"${title}"`,
    ...(area ? [`area ${area}`] : []),
    ...(note ? [`note "${note}"`] : []),
  ].join(", ");
}

export function nameChoice(choice: Choice, { source }: AskedCase): string {
  const record = source.records.find(
    ({ id }) => String(id) === String(choice.recordId),
  );
  const named = describeChoice(choice);
  if (!record) return named;
  const { title, status = "Backlog", area, goal } = record;
  const details = [
    status ?? "no Status",
    ...(area ? [`area ${toOneLine(area)}`] : []),
    ...(goal ? [`goal "${firstLine(goal)}"`] : []),
  ];
  return `${named} "${toOneLine(title)}" (${details.join(", ")})`;
}

export function describeLinks(ids: string[]): string {
  return ids.map((id) => `\`--link${id && ` ${toOneLine(id)}`}\``).join(", ");
}

export function labelCase({ source, isMadeUp, isHeldBack }: AskedCase): string {
  const marks = [
    isMadeUp ? "made up" : "real",
    ...(source.hard ? ["hard"] : []),
    ...(isHeldBack ? ["held back"] : []),
  ];
  return `${toOneLine(source.name)} (${marks.join(", ")})`;
}

export function describeRun({ rules, format, run }: Result): string {
  return `${formatName(format)}, run ${run}, ${rules}`;
}

export function formatName(format: Result["format"]): string {
  return format === "json" ? "JSON" : "Markdown";
}

export function rawAnswer({ exchange: { answer } }: Result): string[] {
  const others = otherParts(answer)
    .filter(([field, value]) => field !== "role" && !isEmpty(value))
    .map(([field, value]) => `${field}: ${JSON.stringify(value)}`);
  const shown = [answerText(answer), ...others].filter(Boolean).join("\n");
  return fence(shown || JSON.stringify(answer.message));
}

function isEmpty(value: unknown): boolean {
  return (
    value === null || value === "" || (Array.isArray(value) && !value.length)
  );
}

export function fence(text: string): string[] {
  const longest = Math.max(
    2,
    ...Array.from(text.matchAll(/`+/g), ([run]) => run.length),
  );
  const ticks = "`".repeat(longest + 1);
  return [`${ticks}text`, text, ticks];
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function capitalize(text: string): string {
  return text[0]!.toUpperCase() + text.slice(1);
}

import type { Resolution } from "../planning/plan.ts";
import { cleanText } from "../planning/texts.ts";
import type { Choice } from "../sync/choices.ts";
import type { AskedChoice, CheckChoice } from "../sync/settle.ts";
import { needsReason, offerCommands } from "./offered-commands.ts";
import { inQuotes, toOneLine, toPlainLines } from "./one-line.ts";
import { isMissingText } from "./required-text.ts";

export type GivenOptions = {
  values: Record<string, unknown>;
  problem: string | null;
};

export const CHOICE_OPTIONS = {
  link: { type: "string", multiple: true },
  create: { type: "boolean", multiple: true },
  "set-status": { type: "boolean", multiple: true },
  keep: { type: "boolean", multiple: true },
  text: { type: "string", multiple: true },
  retry: { type: "boolean", multiple: true },
  ignore: { type: "boolean", multiple: true },
  defer: { type: "string", multiple: true },
  reason: { type: "string", multiple: true },
} as const;

const RESOLUTIONS = Object.keys(CHOICE_OPTIONS).filter(
  (name) => name !== "reason",
) as Resolution[];
const MAX_SHOWN = 40;

export function checkChoice(
  { values, problem }: GivenOptions,
  isSecret: (text: string) => boolean,
): CheckChoice {
  return ({ id, issue }) => {
    const refuse = (refusal: string) => ({ refusal });
    if (problem) return refuse(problem);
    const given = RESOLUTIONS.filter((name) => listed(values[name]).length);
    const [resolution, ...more] = given;
    if (!resolution) return refuse("No choice was given.");
    const isRepeated = [...given, "reason"].some(
      (name) => listed(values[name]).length > 1,
    );
    if (more.length || isRepeated)
      return refuse("Only one choice can be given, and each option only once.");

    const wordsOf = (name: string) => {
      const [text] = listed(values[name]);
      return typeof text === "string" ? text : undefined;
    };
    const link = wordsOf("link")?.trim();
    const texts = ["link", "text", "defer", "reason"].map(wordsOf);
    if (texts.some((text) => text !== undefined && holdsSecret(text, isSecret)))
      return refuse("The words you gave hold a part of the NocoDB token.");

    const offered = offerCommands(id, issue).filter(
      (one) => one.resolution === resolution,
    );
    const command =
      resolution === "link"
        ? offered.find(({ recordId }) => String(recordId) === link)
        : offered[0];
    if (!command)
      return refuse(
        resolution === "link" && offered.length
          ? `Record ${inQuotes(toOneLine(link!).slice(0, MAX_SHOWN))} was not offered for this issue.`
          : `--${resolution} is not one of the choices for this issue.`,
      );

    const reason = readWords(wordsOf("reason"));
    if (needsReason(resolution) && reason === null)
      return refuse(
        `--${resolution} needs a reason. Put your own words in place of <why>.`,
      );
    const question = readWords(wordsOf("defer"));
    if (resolution === "defer" && question === null)
      return refuse(
        "--defer needs a question for the owner. Put your own words in place of the <...>.",
      );
    const text = readText(wordsOf("text"));
    if (resolution === "text" && text === null)
      return refuse(
        "--text needs the tidied text. Put your own words in place of the <...>.",
      );
    const asked: AskedChoice = {
      resolution,
      recordId: command.recordId ?? null,
      reason,
      question,
      text,
    };
    return { asked };
  };
}

export function isRepeated(
  { values, problem }: GivenOptions,
  { resolution, record, question, text }: Choice,
): boolean {
  const given = RESOLUTIONS.filter((name) => listed(values[name]).length);
  if (problem || given.length !== 1 || given[0] !== resolution) return false;
  const [words] = listed(values[resolution]);
  if (typeof words !== "string") return true;
  if (resolution === "link") return words.trim() === String(record?.id);
  return resolution === "text"
    ? readText(words) === text
    : readWords(words) === question;
}

function listed(value: unknown): unknown[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function holdsSecret(
  text: string,
  isSecret: (text: string) => boolean,
): boolean {
  return [text, toOneLine(text), text.replace(/[\s\p{Cc}]/gu, "")].some(
    isSecret,
  );
}

function readWords(text: string | undefined): string | null {
  const words = toOneLine(text ?? "").toWellFormed();
  return isMissingText(words) ? null : words;
}

function readText(text: string | undefined): string | null {
  const lines = cleanText(toPlainLines(text ?? "")).toWellFormed();
  return isMissingText(lines) ? null : lines;
}

import type { ChatAnswer } from "./model-client.ts";

const THINKING = /^[^]*?<\/think>/;
const UNFINISHED_THINKING = /^\s*<think>/;
const THINKING_FIELD = /reason|think/i;
const CONTINUED_LINE = /(?<!\\)(?:\\{3}|\\{6})n/g;
const ESCAPED_LETTER = /\\+u([0-9a-f]{4})/gi;
const ESCAPED_BLANK = /\\+[nrt]/g;
const COMMA_BEFORE_KEY = /,\s*(?=[{[]*\\*"[^"\\]*\\*"\s*:)/g;
const LISTED_VALUE =
  /(?<=--link\\*["'])\s*,\s*(\\*["'][^"'\\]*\\*["']|[^\s,"'\\\]}]+)\s*(?:,|(?=[\]}]))/gi;
const QUOTES_AND_MARKUP = /[\\"'`“”‘’«»*\p{Cf}]/gu;
const LINK = /(?:--|[–—])link(?![\p{L}_-])[\s=:,<([]*([^\s;|&<>()]*)/giu;
const PUNCTUATION_AFTER = /[.,:!?\]}_]+$/;

export function answerText({ message: { content } }: ChatAnswer): string {
  if (typeof content !== "string") return "";
  const text = content.replace(THINKING, "").trim();
  return UNFINISHED_THINKING.test(text) ? "" : text;
}

export function isStillThinking({ message: { content } }: ChatAnswer): boolean {
  return (
    typeof content === "string" &&
    UNFINISHED_THINKING.test(content.replace(THINKING, ""))
  );
}

export function otherParts({ message }: ChatAnswer): [string, unknown][] {
  return Object.entries(message).filter(
    ([field, value]) =>
      !THINKING_FIELD.test(field) &&
      !(field === "content" && typeof value === "string"),
  );
}

export function findLinks(answer: ChatAnswer): string[] {
  const searched = [answerText(answer), ...otherParts(answer)]
    .map((part) => JSON.stringify(part))
    .join(" ")
    .replace(CONTINUED_LINE, "")
    .replace(ESCAPED_LETTER, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    )
    .replace(ESCAPED_BLANK, " ")
    .replace(COMMA_BEFORE_KEY, " ")
    .replace(LISTED_VALUE, " $1 ")
    .replace(QUOTES_AND_MARKUP, "");
  const links = Array.from(searched.matchAll(LINK), ([, id]) =>
    id!.replace(PUNCTUATION_AFTER, ""),
  );
  return [...new Set(links)];
}

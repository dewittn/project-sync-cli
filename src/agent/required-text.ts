export const PLACEHOLDERS = {
  reason: "<why>",
  text: "<the tidied text>",
  question: "<your question for the owner>",
};

const PRINTED = Object.values(PLACEHOLDERS);
const NOT_SEEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/gu;
const READABLE = /[\p{L}\p{N}]/u;

export function isPlaceholder(text: string): boolean {
  return PRINTED.includes(text.trim());
}

export function isMissingText(text = ""): boolean {
  const seen = text.replace(NOT_SEEN, "");
  return !READABLE.test(seen) || isPlaceholder(seen);
}

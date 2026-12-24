export const PLACEHOLDERS = {
  reason: "<why>",
  text: "<the tidied text>",
  question: "<your question for the owner>",
};

const PRINTED = Object.values(PLACEHOLDERS);

export function isPlaceholder(text: string): boolean {
  return PRINTED.includes(text.trim());
}

export function isMissingText(text: string | undefined): boolean {
  return !text?.trim() || isPlaceholder(text);
}

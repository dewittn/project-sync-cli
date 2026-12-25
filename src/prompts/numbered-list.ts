import type { Key } from "./keys.ts";

export type Marked = { typed: string; index: number | undefined };

const DIGIT = /^\d$/;

export function moveMark(
  { typed, index }: Marked,
  { name, text }: Key,
  count: number,
): Marked {
  if (name === "up")
    return { typed: "", index: ((index ?? count) + count - 1) % count };
  if (name === "down") return { typed: "", index: ((index ?? -1) + 1) % count };
  if (name === "backspace") return toMarked(typed.slice(0, -1), count);
  if (!DIGIT.test(text)) return { typed, index };
  return addNumber(typed, text, count);
}

export function addNumber(typed: string, text: string, count: number): Marked {
  const longer = toMarked(typed + text, count);
  return longer.index === undefined ? toMarked(text, count) : longer;
}

function toMarked(typed: string, count: number): Marked {
  const number = Number(typed);
  const isListed = number >= 1 && number <= count;
  return { typed, index: isListed ? number - 1 : undefined };
}

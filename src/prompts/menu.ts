import type { Key } from "./keys.ts";
import { addNumber, moveMark } from "./numbered-list.ts";

export type Pointer = { index: number; typed: string };
export type Pressed = "choose" | "back" | "end" | "open" | null;

const NOT_LISTED = "?";
const FASTER: Record<string, string> = { j: "down", k: "up" };

export function pointAt(index: number): Pointer {
  return { index, typed: "" };
}

export function isReturn({ name }: Key): boolean {
  return name === "return" || name === "enter";
}

export function pressKey(
  pointer: Pointer,
  key: Key,
  count: number,
): { pointer: Pointer; pressed: Pressed } {
  const stay = (pressed: Pressed) => ({ pointer, pressed });
  const goTo = (index: number | undefined, typed: string) => ({
    pointer:
      index === undefined
        ? { index: pointer.index, typed: NOT_LISTED }
        : { index, typed },
    pressed: null,
  });
  if (key.number) {
    const { index } = addNumber("", key.number, count);
    if (index === undefined) return stay(null);
    return { pointer: pointAt(index), pressed: "choose" };
  }
  if (key.isPasted || key.isCtrl) return stay(null);
  if (key.text.toLowerCase() === "q") return stay("end");
  if (key.name === "escape") return stay("back");
  if (key.text === " ") return stay("open");
  if (isReturn(key))
    return stay(pointer.typed === NOT_LISTED ? null : "choose");
  if (key.name === "home") return goTo(0, "");
  if (key.name === "end") return goTo(count - 1, "");
  const name = FASTER[key.text] ?? key.name;
  const { index, typed } = moveMark(pointer, { ...key, name }, count);
  return goTo(index, typed);
}

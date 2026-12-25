import { expect, test } from "bun:test";
import type { Key } from "./keys.ts";
import { type Pointer, pointAt, pressKey } from "./menu.ts";

const COUNT = 12;

function key(name: string, more: Partial<Key> = {}): Key {
  return { name, text: "", isCtrl: false, isPasted: false, ...more };
}

const typed = (text: string) => key(text, { text });

function pressAll(start: Pointer, ...keys: Key[]) {
  return keys.reduce(({ pointer }, one) => pressKey(pointer, one, COUNT), {
    pointer: start,
    pressed: null,
  } as ReturnType<typeof pressKey>);
}

test("arrows, j and k, Home and End move the pointer, and it goes round", () => {
  const cases: [number, Key, number][] = [
    [0, key("down"), 1],
    [0, key("up"), COUNT - 1],
    [COUNT - 1, key("down"), 0],
    [3, typed("j"), 4],
    [3, typed("k"), 2],
    [3, key("home"), 0],
    [3, key("end"), COUNT - 1],
  ];
  for (const [from, pressed, to] of cases)
    expect(pressAll(pointAt(from), pressed)).toMatchObject({
      pointer: { index: to },
      pressed: null,
    });
});

test("Return chooses, Esc goes back, q ends and Space opens", () => {
  for (const [pressed, meaning] of [
    [key("return"), "choose"],
    [key("enter"), "choose"],
    [key("escape"), "back"],
    [typed("q"), "end"],
    [typed("Q"), "end"],
    [typed(" "), "open"],
  ] as const)
    expect(pressAll(pointAt(2), pressed)).toEqual({
      pointer: pointAt(2),
      pressed: meaning,
    });
});

test("a number points at its line, also one of two digits, and Return after one that is not listed chooses nothing", () => {
  expect(pressAll(pointAt(0), typed("1"), typed("2")).pointer.index).toBe(11);
  const wrong = pressAll(pointAt(4), typed("0"), key("return"));
  expect(wrong).toMatchObject({ pointer: { index: 4 }, pressed: null });
  const moved = pressAll(wrong.pointer, key("down"), key("return"));
  expect(moved).toMatchObject({ pointer: { index: 5 }, pressed: "choose" });
});

test("a number and Return in one piece choose that line, and nothing when it is not listed", () => {
  const sent = (number: string) =>
    pressAll(pointAt(0), key("return", { isPasted: true, number }));
  expect(sent("3")).toMatchObject({ pointer: { index: 2 }, pressed: "choose" });
  expect(sent("99")).toEqual({ pointer: pointAt(0), pressed: null });
});

test("pasted keys and keys with Ctrl do nothing", () => {
  for (const one of ["return", "escape", "down", "q", "3", " "])
    for (const more of [{ isPasted: true }, { isCtrl: true }])
      expect(pressAll(pointAt(2), key(one, { text: one, ...more }))).toEqual({
        pointer: pointAt(2),
        pressed: null,
      });
});

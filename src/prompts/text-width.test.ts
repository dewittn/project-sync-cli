import { expect, test } from "bun:test";
import {
  shorten,
  takeEnd,
  takeStart,
  toSafeText,
  widthOf,
  wrap,
} from "./text-width.ts";

const SAMPLES = [
  "Plain words",
  "Ásh tray, e\u0301clair",
  "木の椅子を直す",
  "수레를 고치다",
  "ｆｕｌｌ width",
  "🎻 lute",
  "👩‍🌾 farm 👍🏽",
  "🇳🇱 flag",
  "1️⃣ first",
  "❤️ heart",
  "✂ scissors",
  "“quotes” … – →",
];
const LONG = [
  "Repaint the rowing boat that lies behind the shed near the old mill",
  `  ${"木".repeat(60)}`,
  `      | ${"unbroken".repeat(12)}`,
  "       record 12 · On Deck · Goal: 🎻 violin 🎻 viola 🎻 cello 🎻 bass, all of them",
  "  12  Link it to a record with a name that takes far more than one line",
];

test("the width of a text is what a terminal shows", () => {
  for (const text of SAMPLES)
    expect({ text, width: widthOf(text) }).toEqual({
      text,
      width: Bun.stringWidth(text),
    });
});

test("no line is wider than the terminal, and no letter is lost", () => {
  for (const width of [20, 40, 80])
    for (const text of LONG) {
      const lines = wrap(text, width).split("\n");
      for (const line of lines)
        expect(Bun.stringWidth(line)).toBeLessThanOrEqual(width);
      const letters = (one: string) => one.replace(/[\s|]/g, "");
      expect(letters(lines.join(""))).toBe(letters(text));
    }
});

test("lines that fit, and empty ones, stay as they are", () => {
  const text = "one\n\n  two\n      | three";
  expect(wrap(text, 80)).toBe(text);
});

test("a long line goes on under its own text", () => {
  expect(wrap("  12  aaaa bbbb cccc", 16)).toBe("  12  aaaa bbbb\n      cccc");
  expect(wrap("      | aaaa bbbb", 14)).toStartWith("      | aaaa");
  for (const line of wrap("      | aaaa bbbb cccc dddd", 20).split("\n"))
    expect(line).toStartWith("      | ");
});

test("text from the data can't move the cursor or change the screen", () => {
  const nasty =
    "a\u001b[2Jb\rc\u0007d\u009b1me\u202ef\u2066g\u2028h\u0000i\tj\ud800k";
  const safe = toSafeText(nasty);
  expect(safe).toBe("a[2Jbcd1mefghi j\ufffdk");
  expect(toSafeText("two\nlines")).toBe("two\nlines");
});

test("a text is cut between letters, never inside one", () => {
  expect(shorten("木の椅子", 8)).toBe("木の椅子");
  expect(shorten("木の椅子", 7)).toBe("木の椅…");
  expect(takeStart("👩‍🌾👩‍🌾", 3)).toBe("👩‍🌾");
  expect(takeEnd("ab👩‍🌾", 3)).toBe("b👩‍🌾");
});

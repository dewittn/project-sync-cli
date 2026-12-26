import { expect, test } from "bun:test";
import {
  type Random,
  seededRandom,
  shuffle,
} from "../../dev/planning/generate.ts";
import { pick } from "../../dev/review/any-questions.ts";
import { toText } from "../../dev/review/scripted-canvas.ts";
import { toFrame, type View } from "../prompts/canvas.ts";
import { type Row, widthOfRow } from "../prompts/styled.ts";
import {
  type Chooser,
  drawMessage,
  drawQuestion,
  drawWhole,
  drawWholePreview,
  howMuchIsSeen,
  type Question,
} from "./draw.ts";
import type { Preview } from "./preview.ts";
import type { Cell, Side } from "./sides.ts";
import { BOARD } from "./wording.ts";

const ALLOWED = new Set(["1049", "25", "2026"]);
const COLOURS = /^\[(?:[\d;]*m|H|2K|\?(\d+)[hl])/;
const NASTY = [
  "Plain words about a garden fence",
  "\u001b[2J\u001b[31mred\u001b[H and up",
  "\u009b31mred \u0007bell \u0008back\rstart",
  "right to left \u202e\u2066 marks \u200f",
  "学习日语和一点点别的东西".repeat(6),
  "👩‍👩‍👧‍👦 family 🪁🇩🇪👍🏽 ".repeat(5),
  "Cafe\u0301 de\u0301ja\u0300 vu ".repeat(9),
  `${"x".repeat(300)} end`,
  "tab\there\u2028and\u0085there",
  "",
  Array.from({ length: 200 }, (_, line) => `Line ${line + 1}`).join("\n"),
];
const SIZES = [40, 47, 60, 79, 80, 100, 141, 200].flatMap((columns) =>
  [10, 13, 24, 70].map((rows) => ({ columns, rows })),
);

function anyPreview(random: Random): Preview {
  const cell = (): Cell => ({
    now: pick(NASTY, random),
    then: random() < 0.5 ? pick(NASTY, random) : null,
  });
  const side = (): Side => ({
    title: cell(),
    area: cell(),
    status: cell(),
    text: cell(),
  });
  return {
    sides: {
      things: { ...side(), state: "open", closedOn: null },
      nocodb: random() < 0.8 ? side() : null,
      recordId: 7,
      differing: random() < 0.5 ? ["title", "text"] : [],
    },
    merged:
      random() < 0.3
        ? {
            note: pick(NASTY, random),
            goal: pick(NASTY, random),
            keepsNote: random() < 0.5,
            keepsGoal: random() < 0.5,
            typed: random() < 0.3 ? pick(NASTY, random) : null,
          }
        : null,
    says: random() < 0.5 ? [pick(NASTY, random)] : [],
    confirm: null,
    loses: null,
    isRefused: false,
  };
}

function anyChooser(random: Random): Chooser {
  const labels = Array.from({ length: 1 + Math.floor(random() * 9) }, () => ({
    text: "Link to ",
    name: pick(NASTY, random),
    tail: "record 3",
  }));
  const line = { before: pick(NASTY, random), after: pick(NASTY, random) };
  const index = Math.floor(random() * labels.length);
  return pick<Chooser>(
    [
      { kind: "menu", labels, index },
      { kind: "menu", labels, index, heading: pick(NASTY, random) },
      { kind: "search", labels, index, line, hint: "9 of 12" },
      { kind: "text", line },
    ],
    random,
  );
}

function anyQuestion(random: Random): Question {
  return {
    title: pick(NASTY, random),
    matter: pick(NASTY, random),
    asked: random() < 0.3 ? pick(NASTY, random) : null,
    chooser: anyChooser(random),
    preview: random() < 0.9 ? anyPreview(random) : null,
  };
}

function checkFrame(
  view: View,
  size: { columns: number; rows: number },
): Row[] {
  const rows = view(size);
  expect(rows.length).toBe(size.rows);
  expect(toText(rows).replaceAll("\n", "")).not.toMatch(/[\p{Control}]/u);
  const [, ...codes] = toFrame(view, size, true).split("\u001b");
  const unknown = codes.filter((code) => {
    const [found, mode] = COLOURS.exec(code) ?? [];
    return !found || (mode && !ALLOWED.has(mode));
  });
  expect(unknown).toEqual([]);
  return rows;
}

function questionWith(preview: Partial<Preview>): Question {
  const none: Cell = { now: "", then: null };
  const side = { title: none, area: none, status: none, text: none };
  return {
    title: "Mend the kite",
    matter: "It has no record.",
    asked: null,
    chooser: { kind: "menu", labels: [{ text: "Link" }], index: 0 },
    preview: {
      sides: {
        things: { ...side, state: "open", closedOn: null },
        nocodb: side,
        recordId: 7,
        differing: [],
      },
      merged: null,
      says: [],
      confirm: null,
      loses: null,
      isRefused: false,
      ...preview,
    },
  };
}

test("the drawing holds at every size and for every text: it fills the window, the keys are at the bottom, and data sends no control code", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = seededRandom(seed);
    const question = anyQuestion(random);
    for (const size of shuffle(SIZES, random).slice(0, 5)) {
      const rows = checkFrame(drawQuestion(question), size);
      const text = toText(rows);
      if (question.chooser.kind !== "text") expect(text).toContain("❯");
      expect(text.split("\n").at(-1)).toMatch(
        /^ (↑↓ move|type to|Return|Space|Tab)/,
      );
      if (question.preview) {
        const { preview } = question;
        const whole = drawWhole((width) => drawWholePreview(preview, width), {
          top: 3,
        });
        checkFrame(whole, size);
      }
    }
  }
}, 300_000);

test("a frame is never wider than the window, whatever a view draws", () => {
  for (const { columns, rows } of SIZES) {
    const frame = toFrame(
      () =>
        NASTY.map((text) => [{ text: text.replace(/[\p{Control}]/gu, "") }]),
      { columns, rows },
      false,
    );
    const lines = Bun.stripANSI(frame).split("\r\n");
    expect(lines).toHaveLength(rows);
    for (const line of lines)
      expect(widthOfRow([{ text: line }])).toBeLessThanOrEqual(columns);
  }
});

test("Colour Is Never The Only Sign: every line that is lost or new carries its sign, also where it wraps", () => {
  const long = (word: string) => `${word} `.repeat(40).trim();
  for (const columns of [40, 80, 140]) {
    const question = questionWith({});
    const text = { now: long("old"), then: long("new") };
    question.preview!.sides.nocodb!.text = text;
    const rows = drawQuestion(question)({ columns, rows: 60 });
    const signs = { old: 0, new: 0 };
    for (const [index, line] of toText(rows).split("\n").entries()) {
      const [word] = /old|new/.exec(line) ?? [];
      if (!word) continue;
      signs[word as "old" | "new"]++;
      expect(line).toContain(word === "old" ? "- old" : "+ new");
      const tones = rows[index]!.flatMap(({ tone }) => tone ?? []);
      expect(tones).toContain(word === "old" ? "lost" : "new");
    }
    expect(signs.old).toBeGreaterThan(1);
    expect(signs.new).toBeGreaterThan(1);
  }
});

test("the text that is left out is counted, and the review knows how much was seen", () => {
  const lines = Array.from({ length: 200 }, (_, line) => `Line ${line + 1}`);
  const question = questionWith({});
  question.preview!.sides.nocodb!.text = { now: lines.join("\n"), then: null };
  const small = { columns: 80, rows: 24 };
  const drawn = toText(drawQuestion(question)(small));
  const last = Number(/Line (\d+)\n[^\n]*…/.exec(drawn)![1]);
  expect(drawn).toContain(`… ${200 - last} more lines`);
  expect(drawn).toContain(BOARD.space);
  expect(howMuchIsSeen(question, small)).toBe("all but some text");
  expect(howMuchIsSeen(question, { columns: 80, rows: 260 })).toBe("all");
  expect(howMuchIsSeen(question, { columns: 80, rows: 10 })).toBe("not all");
  expect(howMuchIsSeen(question, { columns: 39, rows: 260 })).toBe("not all");
});

test("sides are next to each other from 80 columns on, and below each other in less", () => {
  const question = questionWith({});
  const isBeside = (columns: number) =>
    /THINGS.*NOCODB/.test(
      toText(drawQuestion(question)({ columns, rows: 40 })),
    );
  expect([60, 79, 80, 100, 140].map(isBeside)).toEqual([
    false,
    false,
    true,
    true,
    true,
  ]);
});

test("a message wraps to the width of the window", () => {
  const rows = drawMessage("word ".repeat(40))({ columns: 40, rows: 10 });
  expect(rows.length).toBeGreaterThan(4);
  for (const row of rows) expect(widthOfRow(row)).toBeLessThanOrEqual(40);
});

test("what has no room is announced: the table, the lines below it and the key that shows them", () => {
  const says = [
    `Record 1 loses the UUID. ${"It goes on the list. ".repeat(3)}END`,
  ];
  const wide = { now: "Old name", then: "New name" };
  const question = questionWith({ says });
  const side = question.preview!.sides.nocodb!;
  Object.assign(side, { title: wide, area: wide, status: wide, text: wide });
  for (const columns of [40, 50, 60, 80, 100])
    for (let rows = 10; rows <= 40; rows++) {
      const size = { columns, rows };
      const text = toText(drawQuestion(question)(size));
      const isWhole =
        text.includes("END") && text.match(/\+ New name/g)?.length === 4;
      expect({ size, seen: howMuchIsSeen(question, size) === "all" }).toEqual({
        size,
        seen: isWhole,
      });
      expect({ size, isTold: text.includes(BOARD.space) }).toEqual({
        size,
        isTold: !isWhole,
      });
      if (isWhole) continue;
      expect(text.split("\n").slice(0, -1).join("\n")).toContain("…");
    }
});

test("A terminal without colour: a lost or new line can't be taken for an item of a list", () => {
  const question = questionWith({});
  question.preview!.sides.nocodb!.text = {
    now: "- Buy oil.\n- Stay.",
    then: "- Stay.\n- Buy wax.",
  };
  const frame = (hasColour: boolean) =>
    Bun.stripANSI(
      toFrame(drawQuestion(question), { columns: 100, rows: 30 }, hasColour),
    );
  for (const line of ["-│- Buy oil.", "  - Stay.", "+│- Buy wax."])
    expect(frame(false)).toContain(line);
  expect(frame(true)).toContain("- - Buy oil.");
  expect(frame(true)).not.toContain("│");
});

test("a change that has no room still shows its sign, for every value on either side", () => {
  const some = (word: string, count: number) =>
    Array.from({ length: count }, (_, at) => `${word} ${at + 1}.`).join("\n");
  const changes: Cell[] = [
    { now: some("Stay", 6), then: `${some("Stay", 6)}\n${some("Add", 2)}` },
    { now: `${some("Stay", 6)}\nLost.`, then: some("Stay", 6) },
    { now: some("Old", 5), then: some("New", 5) },
    { now: "", then: some("New", 9) },
  ];
  const signsAt = (
    question: Question,
    size: { columns: number; rows: number },
  ) => {
    const rows = drawQuestion(question)(size);
    return (["lost", "new"] as const).filter((tone) =>
      rows.flat().some((one) => one.tone === tone && /^[-+]/.test(one.text)),
    );
  };
  for (const side of ["things", "nocodb"] as const)
    for (const text of changes) {
      const question = questionWith({ says: ["One.", "Two."] });
      question.preview!.sides[side]!.text = text;
      const whole = signsAt(question, { columns: 140, rows: 200 });
      for (const columns of [40, 60, 80, 100, 140])
        for (let rows = 10; rows <= 50; rows++) {
          const size = { columns, rows };
          if (howMuchIsSeen(question, size) === "not all") continue;
          expect({ side, text, size, signs: signsAt(question, size) }).toEqual({
            side,
            text,
            size,
            signs: whole,
          });
        }
    }
});

test("a problem with a typed text is shown at every height, and the input with it", () => {
  const line = { before: "typed", after: "" };
  const problem = "That has no words in it, so it is not used.";
  const question = {
    ...questionWith({ says: ["One."] }),
    chooser: { kind: "text" as const, line },
    problem,
  };
  for (const columns of [40, 60, 100])
    for (let rows = 10; rows <= 30; rows++) {
      const text = toText(drawQuestion(question)({ columns, rows }));
      expect(text.replace(/\s+/g, " ")).toContain(problem);
      expect(text).toContain("New text  typed");
    }
});

test("the search box stays in a short window while the pointer moves down", () => {
  const labels = Array.from({ length: 9 }, (_, at) => ({ text: `Cup ${at}` }));
  for (let index = 0; index < labels.length; index++) {
    const line = { before: "cup", after: "" };
    const chooser = { kind: "search" as const, labels, index, line, hint: "9" };
    const question = { ...questionWith({}), chooser };
    for (const rows of [10, 12, 15, 24]) {
      const text = toText(drawQuestion(question)({ columns: 80, rows }));
      expect(text).toContain("Record  cup");
      expect(text).toContain(`❯ ${index + 1}  Cup ${index}`);
    }
  }
});

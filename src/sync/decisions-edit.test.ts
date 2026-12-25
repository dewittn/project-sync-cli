import { expect, test } from "bun:test";
import { seededRandom } from "../../dev/planning/generate.ts";
import { EMPTY_DECISIONS_FILE, parseDecisions } from "./decisions.ts";
import { type DecisionLine, editDecisions, toNote } from "./decisions-edit.ts";

const FILE = "decisions.md";
const PROJECT = "Abcdefghijklmnopqrstuv";
const LINE: DecisionLine = {
  section: "ignored records",
  id: "12",
  note: "Two kites",
};
const OWN = `\uFEFF# Mine\n\n>  Keep   this.\n## Deferred issues\n*  \`uuid_conflict:P1\` |  Which  | one? \n\n\n##   ignored   RECORDS: ##\n+ 7\n\t- 8 |\n> between\n\n## Reviewed merges ##\n`;
const FILES: [string, string][] = [
  ["the empty file", EMPTY_DECISIONS_FILE],
  ["a file with habits of its own", OWN],
  ["no line break at the end", OWN.trimEnd()],
  ["an item without a line break at the end", "## Ignored records\n- 7"],
  ["a missing section", "## Ignored projects\n"],
  ["a missing section and no line break", `## Ignored projects\n- ${PROJECT}`],
  [
    "the same section twice",
    "## Ignored records\n- 7\n## Ignored records\n- 8",
  ],
];
const ENDS: [string, string][] = [
  ["\\n", "\n"],
  ["\\r\\n", "\r\n"],
  ["\\r", "\r"],
];

const add = (text: string, lines = [LINE]) =>
  editDecisions(text, { add: lines, remove: [] }, FILE);
const remove = (text: string, line = LINE) =>
  editDecisions(text, { add: [], remove: [line] }, FILE);

for (const [name, unix] of FILES)
  for (const [end, lineEnd] of ENDS) {
    const text = unix.replaceAll("\n", lineEnd);
    test(`One line is added to ${name}, with ${end}: every other character stays`, () => {
      const edited = add(text);
      expect(parseDecisions(edited, FILE).ignored.records).toContain("12");
      const at = edited.indexOf("- 12 | Two kites");
      expect(at).toBeGreaterThan(-1);
      const others = edited.replace("- 12 | Two kites", "");
      const plain = (one: string) =>
        one.replaceAll(/[\r\n]/g, "").replace("## Ignored records", "");
      expect(plain(others)).toBe(plain(text));
      if (lineEnd !== "\n" && text.includes(lineEnd))
        expect(edited.replaceAll(lineEnd, "")).not.toMatch(/\n/);
    });

    test(`A line that was added to ${name}, with ${end}, is taken out without a trace`, () => {
      const edited = remove(add(text));
      const isNewSection = !/ignored\s+records/i.test(text);
      if (isNewSection) expect(edited.startsWith(text)).toBe(true);
      else expect(edited).toBe(text);
    });
  }

test("Nothing is done when the line is there already, or not there", () => {
  const edited = add(EMPTY_DECISIONS_FILE);
  expect(add(edited, [{ ...LINE, note: "Another note" }])).toBe(edited);
  expect(remove(EMPTY_DECISIONS_FILE)).toBe(EMPTY_DECISIONS_FILE);
});

test("A deferral is taken out only while it says what it said before", () => {
  const line: DecisionLine = {
    section: "deferred issues",
    id: "invalid_value:P1",
    note: "Which?",
  };
  const edited = add(EMPTY_DECISIONS_FILE, [line]);
  expect(remove(edited, { ...line, note: "Wait." })).toBe(edited);
  expect(remove(edited, line)).toBe(EMPTY_DECISIONS_FILE);
});

test("A file that can't be read stops the edit", () => {
  for (const text of ["", "- 12", "## Ignored records\nno item", "## Else\n"])
    expect(() => add(text)).toThrow(FILE);
});

test("A note is one line, whatever it holds", () => {
  for (const words of [
    "one\ntwo",
    "one\r\ntwo",
    "one\u2028two",
    "one\0two",
    "one\u202etwo",
    " one\u0085 two ",
  ])
    expect(toNote(words)).toBe("one two");
  expect(toNote("half \ud800 letter \uFFFD")).toBe("half ? letter ?");
});

test("Any lines, added and taken out in any order, leave the owner's own lines alone", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const random = seededRandom(seed);
    const [, start] = FILES[Math.floor(random() * FILES.length)]!;
    const [, lineEnd] = ENDS[Math.floor(random() * ENDS.length)]!;
    const text = start.replaceAll("\n", lineEnd);
    const own = text.split(lineEnd).filter((line) => line.trim());
    let edited = text;
    for (let turn = 0; turn < 8; turn++) {
      const line: DecisionLine = {
        section: random() < 0.5 ? "ignored records" : "deferred issues",
        id: "",
        note: ["Why?", "a | b", "## Ignored projects", "- 5"][
          Math.floor(random() * 4)
        ]!,
      };
      const number = 100 + Math.floor(random() * 4);
      line.id =
        line.section === "ignored records"
          ? String(number)
          : `invalid_value:P${number}`;
      edited = random() < 0.6 ? add(edited, [line]) : remove(edited, line);
      const lines = edited.split(lineEnd);
      const kept = lines.filter((one) => own.includes(one));
      expect({ seed, kept }).toEqual({
        seed,
        kept: expect.arrayContaining(own),
      });
    }
  }
});

import { expect, test } from "bun:test";
import { EMPTY_DECISIONS_FILE, parseDecisions } from "./decisions.ts";

const PROJECT = "PKitexxxxxxxxxxxxxxxxx";
const MERGE = `notes_merged:${PROJECT}:3:20260105T080000-ab12`;
const parse = (text: string) => parseDecisions(text, "/d/decisions.md");

test("a new file holds no decisions", () => {
  expect(parse(EMPTY_DECISIONS_FILE)).toEqual({
    ignored: { projects: [], records: [] },
    deferred: new Map(),
    reviewedMerges: new Set(),
  });
});

test("a file edited by hand is read, whatever its line ends, order and marks", () => {
  const text = [
    "\uFEFF# My decisions",
    "> Some words of my own.",
    "##  Deferred Issues:",
    `* unmatched_project:${PROJECT} | Is it "old" | or new?`,
    "",
    "### Ignored projects",
    `- \`${PROJECT}\` | not a project`,
    "## Ignored records ##",
    "+ 12",
    "## Reviewed merges",
    `- ${MERGE}`,
  ];
  for (const end of ["\n", "\r\n", "\r"])
    expect(parse(text.join(end))).toEqual({
      ignored: { projects: [PROJECT], records: ["12"] },
      deferred: new Map([
        [`unmatched_project:${PROJECT}`, 'Is it "old" | or new?'],
      ]),
      reviewedMerges: new Set([MERGE]),
    });
});

test.each([
  ["## Ignored project\n", 1, 'no section "Ignored project"'],
  ["\n## Ignored projects\n- Kite", 3, "UUID of a Things project"],
  ["## Ignored projects\nKite", 2, 'must start with "- "'],
  ["## Ignored records\n- 12 and 13", 2, "number of a NocoDB record"],
  ["## Deferred issues\n- unmatched_project:P1", 2, "needs a question"],
  ["## Deferred issues\n- P1 | Why?", 2, "the key of an issue"],
  ["## Reviewed merges\n- unmatched_project:P1", 2, "the key of a merge"],
  [`- ${PROJECT}`, 1, "above the first section"],
  [`${PROJECT}\n## Ignored projects\n`, 1, "above the first section"],
  ["# Decisions\n\nLeave the kite alone.\n", 3, "above the first section"],
  ["# Decisions\n# Kites\n", 2, 'no section "Kites"'],
  ["# Ignored records\n- 01", 2, "number of a NocoDB record"],
  [`## Ignored projects\nKite\n> note\n- ${PROJECT}`, 2, 'start with "- "'],
  ["## Ignored records\n- 0", 2, "number of a NocoDB record"],
])(
  "the mistake in %j stops the run and its line is named",
  (text, line, problem) => {
    expect(() => parse(text)).toThrow(`Line ${line} of /d/decisions.md`);
    expect(() => parse(text)).toThrow(problem);
  },
);

test("a file that is not saved as UTF-8 stops the run", () => {
  const text = `## Ignored projects\n- ${PROJECT}\n`;
  const saved = Buffer.from(`\uFEFF${text}`, "utf16le").toString("utf8");
  expect(() => parse(saved)).toThrow("not saved as UTF-8");
  const withoutMark = Buffer.from(text, "utf16le").toString("utf8");
  expect(() => parse(withoutMark)).toThrow("Line 1 of /d/decisions.md");
});

test.each(["", " \n\n", "\uFEFF", "# Decisions\n> A note\n"])(
  "a file without a section, such as %j, stops the run",
  (text) => {
    expect(() => parse(text)).toThrow("/d/decisions.md cannot be used");
  },
);

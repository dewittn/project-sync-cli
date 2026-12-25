import { Failure } from "../failure.ts";
import type { IgnoreList } from "../planning/input.ts";

export type Decisions = {
  ignored: IgnoreList;
  deferred: Map<string, string>;
  reviewedMerges: Set<string>;
};

export type SectionName =
  | "ignored projects"
  | "ignored records"
  | "deferred issues"
  | "reviewed merges";

type Item = { id: string; note: string };
type Section = {
  isId: (id: string) => boolean;
  expected: string;
  needsNote?: string;
  add: (decisions: Decisions, item: Item) => void;
};

const PROJECT_ID = /^[A-Za-z0-9-]{20,}$/;
const RECORD_ID = /^[1-9]\d*$/;
const ISSUE_KEY = /^[a-z]+_[a-z]+:\S+$/;
const MERGE_KEY = /^notes_merged:\S+$/;
const BULLET = /^[-*+]\s+(.*)$/;
const HEADING = /^(#+)\s*(.*?)\s*#*$/;
const COMMENT = ">";
const NOT_UTF8 = /[\0\uFFFD]/;
const DIVIDER = "|";

const SECTIONS: Record<SectionName, Section> = {
  "ignored projects": {
    isId: (id) => PROJECT_ID.test(id),
    expected: "the UUID of a Things project",
    add: ({ ignored }, { id }) => ignored.projects.push(id),
  },
  "ignored records": {
    isId: (id) => RECORD_ID.test(id),
    expected: "the number of a NocoDB record",
    add: ({ ignored }, { id }) => ignored.records.push(id),
  },
  "deferred issues": {
    isId: (id) => ISSUE_KEY.test(id),
    expected: "the key of an issue",
    needsNote: "a question",
    add: ({ deferred }, { id, note }) => deferred.set(id, note),
  },
  "reviewed merges": {
    isId: (id) => MERGE_KEY.test(id),
    expected: 'the key of a merge, which starts with "notes_merged:"',
    add: ({ reviewedMerges }, { id }) => reviewedMerges.add(id),
  },
};

export const EMPTY_DECISIONS_FILE = `# Decisions for prjsync

> prjsync reads this file at every sync. Write one item per line, as in
> \`- <id> | <note>\`. The keys of issues and merges are in the output of
> \`prjsync sync --verbose\` and \`prjsync status\`. A line that starts with \`>\`, like
> this one, is for people only. prjsync adds and removes lines of its own here,
> and leaves every other line as it is.

## Ignored projects

## Ignored records

## Deferred issues

## Reviewed merges
`;

export const EMPTY_TRIAL_DECISIONS_FILE = EMPTY_DECISIONS_FILE.replace(
  "\n\n",
  "\n\n> This file belongs to the trial on the test table. The real table has a file\n> of its own, and nothing in this one is used there.\n>\n",
);

export function parseDecisions(text: string, file: string): Decisions {
  const decisions: Decisions = {
    ignored: { projects: [], records: [] },
    deferred: new Map(),
    reviewedMerges: new Set(),
  };
  let section: Section | undefined;
  let isTitled = false;
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    const stop = (problem: string) =>
      new Failure(
        `Line ${index + 1} of ${file} cannot be used: ${problem}. Correct it and run the command again.`,
      );
    const content = toContent(line);
    if (NOT_UTF8.test(content))
      throw stop("the file is not saved as UTF-8 text");
    if (content === "" || content.startsWith(COMMENT)) continue;
    const [, marks = "", heading = ""] = HEADING.exec(content) ?? [];
    const isTitle = marks.length === 1 && !section && !isTitled;
    if (isTitle && !isSection(heading)) isTitled = true;
    else if (marks) section = findSection(heading, stop);
    else if (section) addItem(decisions, section, content, stop);
    else
      throw stop(
        `it stands above the first section. Start it with "${COMMENT}" if it is a note for people`,
      );
  }
  if (!section)
    throw new Failure(
      `${file} cannot be used: it is empty or has no section. Bring back an earlier version. If there is none, delete it and make a new one with \`prjsync config --decisions-folder <folder>\`.`,
    );
  return decisions;
}

export function readLine(
  line: string,
):
  | { kind: "section"; section: SectionName }
  | { kind: "item"; id: string }
  | { kind: "other" } {
  const content = toContent(line);
  const [, , heading = ""] = HEADING.exec(content) ?? [];
  if (isSection(heading)) return { kind: "section", section: toName(heading) };
  const item = readItem(content);
  return item ? { kind: "item", id: item.id } : { kind: "other" };
}

function toContent(line: string): string {
  return line.replace(/^\uFEFF/, "").trim();
}

function readItem(content: string): Item | undefined {
  const [, text] = BULLET.exec(content) ?? [];
  if (text === undefined) return undefined;
  const [first = "", ...rest] = text.split(DIVIDER);
  return {
    id: first.trim().replace(/^`(.*)`$/, "$1"),
    note: rest.join(DIVIDER).trim(),
  };
}

function toName(heading: string): SectionName {
  return heading
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/:$/, "") as SectionName;
}

function isSection(heading: string): boolean {
  return Object.hasOwn(SECTIONS, toName(heading));
}

function findSection(
  heading: string,
  stop: (problem: string) => Failure,
): Section {
  if (isSection(heading)) return SECTIONS[toName(heading)];
  throw stop(
    `there is no section "${heading}". The sections are ${Object.keys(SECTIONS).join(", ")}`,
  );
}

function addItem(
  decisions: Decisions,
  { isId, expected, needsNote, add }: Section,
  content: string,
  stop: (problem: string) => Failure,
): void {
  const item = readItem(content);
  if (!item) throw stop('an item must start with "- "');
  const { id, note } = item;
  if (!isId(id))
    throw stop(
      `it must start with ${expected}, and a note goes after "${DIVIDER}"`,
    );
  if (needsNote && !note)
    throw stop(`it needs ${needsNote} after "${DIVIDER}"`);
  add(decisions, { id, note });
}

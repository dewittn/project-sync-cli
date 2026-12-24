import { readShellCommand, type ShellCommand } from "./shell-command.ts";

export type FoundCommand = ShellCommand & {
  source: string;
  isOnItsOwnLine: boolean;
};

const PROGRAM = /(?<![A-Za-z\d-])prjsync(?![\w-])/g;
const COMMAND_NAME = /^prjsync(?:\s+-\S+)*\s+["']?([a-z-]+)/;
const COMMAND_NAMES = [
  "sync",
  "resolve",
  "report",
  "review",
  "config",
  "map",
  "status",
  "test",
];
const ONLY_MARKUP_BEFORE =
  /^\s*(?:(?:>|(?:[-+*$%]|#+|\d+[.)])\s)\s*)*[`*_~]*(?:[$%]\s+)?$/;
const OPENING_MARKUP = /([`*_~]*)(?:[$%]\s+)?$/;
const SEPARATOR_BEFORE = /[;&|(`]\s*(?:[$%]\s+)?$/;
const ONLY_MARKUP = /^[\s`*_~]*$/;

export function findCommands(text: string): FoundCommand[] {
  const found: FoundCommand[] = [];
  const quoted: { from: number; to: number }[] = [];
  for (const { index } of text.matchAll(PROGRAM)) {
    if (quoted.some(({ from, to }) => from < index && index < to)) continue;
    const name = text.slice(index).match(COMMAND_NAME)?.[1];
    if (!name || !COMMAND_NAMES.includes(name)) continue;
    const lineBefore = text.slice(text.lastIndexOf("\n", index - 1) + 1, index);
    const isAfterMarkup = ONLY_MARKUP_BEFORE.test(lineBefore);
    const canStart = isAfterMarkup || SEPARATOR_BEFORE.test(lineBefore);
    if (name !== "resolve" && !canStart) continue;

    const markup = lineBefore.match(OPENING_MARKUP)![1]!;
    const closing = findClosing(text, index, markup);
    const end = closing === -1 ? text.length : closing;
    const command = readShellCommand(text.slice(index, end));
    const source = text.slice(index, index + command.end).trim();
    if (!canStart && !source.includes(" --")) continue;
    found.push({
      ...command,
      source,
      isOnItsOwnLine:
        isAfterMarkup &&
        (closing === -1 || isRestMarkup(text, index + command.end)),
    });
    if (command.isComplete)
      quoted.push(
        ...command.quoted.map(({ from, to }) => ({
          from: index + from,
          to: index + to,
        })),
      );
  }
  return found;
}

function findClosing(text: string, start: number, markup: string): number {
  if (!markup) return -1;
  const closing = [...markup].reverse().join("");
  const first = text.indexOf(closing, start);
  for (let at = first; at !== -1; at = text.indexOf(closing, at + 1))
    if (readShellCommand(text.slice(start, at)).isComplete) return at;
  return first;
}

function isRestMarkup(text: string, from: number): boolean {
  const lineEnd = text.indexOf("\n", from);
  return ONLY_MARKUP.test(
    text.slice(from, lineEnd === -1 ? undefined : lineEnd),
  );
}

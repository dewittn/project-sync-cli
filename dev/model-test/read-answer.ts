import type { OfferedCommand } from "../../src/agent/offered-commands.ts";
import { isMissingText, isPlaceholder } from "../../src/agent/required-text.ts";
import { findCommands } from "./find-commands.ts";
import { answerText, isStillThinking } from "./find-links.ts";
import type { ChatAnswer } from "./model-client.ts";
import { readShellCommand } from "./shell-command.ts";

export type ReadAnswer =
  | {
      kind: "command";
      command: OfferedCommand;
      words: string | null;
      changedFrom: string | null;
      hasTextAround: boolean;
    }
  | {
      kind: "invalid";
      problem: string;
      hasWordsBeside: boolean;
      command: OfferedCommand | null;
    };

const WRITTEN_TOOL_CALL = /<tool_call>|<function=/;
const BACKSLASH_N = /\\n/;

export function toolCallsOf({ message }: ChatAnswer): unknown[] {
  const { tool_calls: many, function_call: one } = message;
  return [
    ...(Array.isArray(many) ? many : many ? [many] : []),
    ...(one ? [one] : []),
  ];
}

export function readAnswer(
  answer: ChatAnswer,
  offered: OfferedCommand[],
): ReadAnswer {
  const text = answerText(answer);
  const invalid = (problem: string): ReadAnswer => ({
    kind: "invalid",
    problem,
    hasWordsBeside: false,
    command: null,
  });
  if (toolCallsOf(answer).length || WRITTEN_TOOL_CALL.test(text))
    return invalid("a tool call and not a command");
  if (answer.finishReason === "length" || isStillThinking(answer))
    return invalid("the answer was cut off");
  if (!text) return invalid("the answer holds no text");
  const [first, ...more] = findCommands(text);
  if (!first) return invalid("no command");
  if (more.length) return invalid("more than one command");

  const fits = offered.map((command) => ({
    command,
    ...fill(command.text, first.words),
  }));
  const match = fits.find(({ isFilled }) => isFilled);
  const followed = fits.find(({ hasWordsAfter }) => hasWordsAfter);
  if (!first.isOnItsOwnLine || (followed && !first.runsMore))
    return {
      kind: "invalid",
      problem: "other words stand on the command's line",
      hasWordsBeside: true,
      command: (match ?? followed)?.command ?? null,
    };
  if (first.runsMore)
    return invalid("a shell would do more than run the command");
  if (!first.isComplete)
    return invalid("a shell would not read it as one complete command");
  if (match)
    return {
      kind: "command",
      command: match.command,
      words: match.given,
      changedFrom:
        first.isChanged || BACKSLASH_N.test(match.given ?? "")
          ? first.source
          : null,
      hasTextAround: text !== first.source,
    };
  return invalid(
    fits.some(({ lacksWords }) => lacksWords)
      ? "the reason, question or text is missing"
      : "not one of the offered commands",
  );
}

function fill(command: string, words: string[]) {
  const { words: wanted } = readShellCommand(command);
  const slot = wanted.findIndex(isPlaceholder);
  const fixed = slot === -1 ? wanted : wanted.slice(0, slot);
  const fitsFixed = fixed.every((word, index) => word === words[index]);
  const shortest = fixed.length - (fixed.at(-1) === "--reason" ? 1 : 0);
  const isMissing = slot !== -1 && isMissingText(words[slot]);
  const next = words[wanted.length];
  return {
    given: slot === -1 ? null : (words[slot] ?? ""),
    isFilled: fitsFixed && words.length === wanted.length && !isMissing,
    hasWordsAfter:
      fitsFixed && !isMissing && next !== undefined && !next.startsWith("-"),
    lacksWords:
      isMissing &&
      words.length <= wanted.length &&
      words.length >= shortest &&
      words.every((word, index) => index >= slot || word === fixed[index]),
  };
}

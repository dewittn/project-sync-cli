import { parseArgs } from "node:util";
import { WORDS } from "../review/wording.ts";
import type { Mode } from "../session.ts";
import type { GivenArguments, Options, OptionValues } from "./command.ts";

const AGENT_COMMANDS = ["sync", "resolve", "report", "status"];
const OWNER_OPTIONS = ["home", "nocodb-url", "nocodb-token", "table-id"];
const OFF = ["", "0", "false"];
const LOOKS_LIKE_OPTION = /^--[a-z]/;
const COPY = "Copy the command as it is printed.";

export function readMode(
  { agent, json }: OptionValues,
  { PRJSYNC_AGENT = "" }: Record<string, string | undefined>,
): Mode {
  const isOn = !OFF.includes(PRJSYNC_AGENT.trim().toLowerCase());
  return {
    isAgent: agent !== undefined || isOn,
    format: json === undefined ? "markdown" : "json",
  };
}

export function agentProblem(
  command: string,
  values: OptionValues,
): string | undefined {
  if (command === "review") return WORDS.forPeople;
  if (!AGENT_COMMANDS.includes(command))
    return `Agent mode allows only these commands: ${AGENT_COMMANDS.join(", ")}. Nothing was changed.`;
  if (OWNER_OPTIONS.some((name) => values[name] !== undefined))
    return "Agent mode does not allow another home folder, address, token or table. Nothing was changed.";
  return undefined;
}

export function readArguments(
  args: string[],
  options: Options,
): GivenArguments & { values: OptionValues } {
  const { values, positionals, tokens } = parseArgs({
    args,
    options,
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  let problem: string | null = null;
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    const { name, value, inlineValue } = token;
    const option = Object.hasOwn(options, name) ? options[name] : undefined;
    if (!option) problem ??= `The command has an unknown option. ${COPY}`;
    else if (option.type === "boolean" && value !== undefined)
      problem ??= `--${name} takes no words after it. ${COPY}`;
    else if (
      option.type === "string" &&
      (value === undefined || (!inlineValue && LOOKS_LIKE_OPTION.test(value)))
    )
      problem ??= `--${name} has no words after it. ${COPY}`;
  }
  return { values, positionals, problem };
}

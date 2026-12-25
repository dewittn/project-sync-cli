import { parseArgs } from "node:util";
import { version } from "../package.json";
import { agentProblem, readArguments, readMode } from "./commands/arguments.ts";
import type { Command, Options, OptionValues } from "./commands/command.ts";
import { configCommand } from "./commands/config.ts";
import { mapCommand } from "./commands/map.ts";
import { reportCommand } from "./commands/report.ts";
import { resolveCommand } from "./commands/resolve.ts";
import { reviewCommand } from "./commands/review.ts";
import { statusCommand } from "./commands/status.ts";
import { syncCommand } from "./commands/sync.ts";
import { testCommand } from "./commands/test.ts";
import { errorCode, Failure } from "./failure.ts";
import { Home } from "./home/home.ts";
import { Report } from "./output/report.ts";
import { type Mode, Session } from "./session.ts";
import { givenValue } from "./settings/settings.ts";

const COMMANDS: Record<string, Command> = {
  config: configCommand,
  map: mapCommand,
  report: reportCommand,
  resolve: resolveCommand,
  review: reviewCommand,
  status: statusCommand,
  sync: syncCommand,
  test: testCommand,
};

const REPLYING = [resolveCommand, reportCommand];

const SHARED_OPTIONS: Options = {
  home: { type: "string" },
  "nocodb-url": { type: "string" },
  "nocodb-token": { type: "string" },
  "table-id": { type: "string" },
  agent: { type: "boolean" },
  json: { type: "boolean" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

const HELP = `prjsync ${version}

Usage: prjsync <command> [options]

${Object.entries(COMMANDS)
  .map(([name, { summary }]) => `  ${name.padEnd(8)} ${summary}`)
  .join("\n")}

Options for every command:
  --home <folder>          Use another home folder (PRJSYNC_HOME)
  --nocodb-url <url>       Use another NocoDB address (PRJSYNC_NOCODB_URL)
  --nocodb-token <token>   Use another token (PRJSYNC_NOCODB_TOKEN)
  --table-id <id>          Use another table (PRJSYNC_TABLE_ID)
  --agent                  Reply for an agent (PRJSYNC_AGENT=1)
  --json                   With --agent, resolve or report: reply with JSON
  --verbose                Show progress
  -h, --help               Show help, also for one command
  -v, --version            Show the version`;

Report.surviveClosedOutput();
process.exitCode = await main(process.argv.slice(2));

async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: SHARED_OPTIONS,
    allowPositionals: true,
    strict: false,
  });
  const name = positionals[0] ?? "";
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  const label = command ? name : "unknown";
  const isVerbose = values.verbose === true;
  const mode = readMode(values, process.env);
  let report = new Report(label, isVerbose, mode);
  try {
    const refusal = mode.isAgent && agentProblem(name, values);
    if (refusal) throw new Failure(refusal);
    const home = await openHome(values);
    report = new Report(label, isVerbose, mode, home);
    await run({ home, report, mode }, command, args);
    return 0;
  } catch (error) {
    await report.fail(error);
    return 1;
  }
}

function openHome({ home }: OptionValues): Promise<Home> {
  const flag = home === true ? "" : (home as string | undefined);
  return Home.open(givenValue("home", { home: flag }, process.env));
}

async function run(
  { home, report, mode }: { home: Home; report: Report; mode: Mode },
  command: Command | undefined,
  args: string[],
): Promise<void> {
  const { values, positionals, problem } = command?.readsOwnArguments
    ? readArguments(args, { ...SHARED_OPTIONS, ...command.options })
    : { ...parseStrictly(args, command?.options), problem: null };
  if (values.version) return report.result(version);
  if (values.help) return report.result(command?.help ?? HELP);
  if (!command)
    throw new Failure(
      `Name one of the commands: ${Object.keys(COMMANDS).join(", ")}. See \`prjsync --help\`.`,
    );
  if (values.json && !mode.isAgent && !REPLYING.includes(command))
    throw new Failure(
      "--json goes with --agent, or with the commands resolve and report.",
    );
  if (positionals.length > 1 && !command.readsOwnArguments)
    throw new Failure("Only one command may be given, and then its options.");
  await command.run(new Session(home, report, values, mode), values, {
    positionals: positionals.slice(1),
    problem,
  });
}

function parseStrictly(args: string[], options: Options = {}) {
  try {
    return parseArgs({
      args,
      options: { ...SHARED_OPTIONS, ...options },
      allowPositionals: true,
    });
  } catch (error) {
    const isUnknown = errorCode(error) === "ERR_PARSE_ARGS_UNKNOWN_OPTION";
    throw new Failure(
      `${isUnknown ? "An option is unknown" : "An option has no value, or one it does not take"}. See \`prjsync --help\`.`,
    );
  }
}

import { confirm, Prompter } from "../prompts/prompter.ts";
import { Token } from "../nocodb/token.ts";
import type { Session } from "../session.ts";
import {
  type Config,
  emptyConfig,
  loadConfigIfAny,
  saveConfig,
} from "../settings/config.ts";
import { filled, refuseTokenInSettings } from "../settings/settings.ts";
import type { Command } from "./command.ts";
import { describeSettings } from "./describe.ts";

const HELP = `Usage: prjsync config [options]

  -s, --set                Ask for each setting. Enter keeps what is there.
  --show                   Show the settings in use, without the token
  --reset                  Remove every setting

  --nocodb-url <url>       Save the NocoDB address
  --nocodb-token <token>   Save the NocoDB token. --set keeps it out of your shell's history.
  --base-name <name>       Save the name of the NocoDB base, shown by --show
  --table-id <id>          Save the table's ID

Only in config.json:
  similarityThreshold      How similar two titles must be to need a decision, above 0 and up to 1 (0.4)
  maxNewThingsProjects     The most projects one sync may create in Things (5)`;

export const configCommand: Command = {
  summary: "Show or change the settings",
  help: HELP,
  options: {
    set: { type: "boolean", short: "s" },
    show: { type: "boolean" },
    reset: { type: "boolean" },
    "base-name": { type: "string" },
  },
  async run(session, values) {
    if (values.show) return showConfig(session);
    if (values.reset) return resetConfig(session);
    const given = readGiven(session, values["base-name"] as string | undefined);
    const hasGiven = Object.values(given).some((value) => value !== undefined);
    if (!values.set && !hasGiven) return session.report.result(HELP);

    const config = (await loadConfigIfAny(session.home)) ?? emptyConfig();
    const answers = values.set ? await askForMissing(given) : given;
    const changed = { ...config, ...withoutUndefined(answers) };
    refuseTokenInSettings(changed);
    await saveConfig(session.home, changed);
    session.report.result(`Saved the settings in ${session.home.folder}`);
  },
};

type Given = Pick<
  Config,
  "nocodbUrl" | "nocodbToken" | "projectName" | "tableId"
>;

function readGiven({ flags }: Session, baseName?: string): Given {
  const token = filled("--nocodb-token", flags["nocodb-token"]);
  return {
    nocodbUrl: filled("--nocodb-url", flags["nocodb-url"]),
    nocodbToken: token ? new Token(token) : undefined,
    projectName: filled("--base-name", baseName),
    tableId: filled("--table-id", flags["table-id"]),
  };
}

async function askForMissing(given: Given): Promise<Given> {
  using prompter = new Prompter();
  const ask = async (question: string) =>
    (await prompter.ask(question)) || undefined;
  const nocodbUrl = given.nocodbUrl ?? (await ask("NocoDB address:"));
  const nocodbToken =
    given.nocodbToken ??
    toToken(await prompter.askHidden("NocoDB token (not shown):"));
  const projectName = given.projectName ?? (await ask("NocoDB base name:"));
  const tableId = given.tableId ?? (await ask("NocoDB table ID:"));
  return { nocodbUrl, nocodbToken, projectName, tableId };
}

async function showConfig(session: Session): Promise<void> {
  const settings = await session.loadSettings();
  session.report.result(describeSettings(session, settings).join("\n"));
}

async function resetConfig(session: Session): Promise<void> {
  if (!(await confirm(`Remove every setting in ${session.home.folder}?`)))
    return session.report.result("Nothing was changed.");
  await saveConfig(session.home, emptyConfig());
  session.report.result("Removed every setting.");
}

function toToken(value: string): Token | undefined {
  return value ? new Token(value) : undefined;
}

function withoutUndefined(given: Given): Given {
  return Object.fromEntries(
    Object.entries(given).filter(([, value]) => value !== undefined),
  );
}

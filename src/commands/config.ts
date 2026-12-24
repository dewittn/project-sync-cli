import { confirm, Prompter } from "../prompts/prompter.ts";
import { Token } from "../nocodb/token.ts";
import { DECISIONS_FILE, DecisionsFolder } from "../home/decisions-folder.ts";
import type { Session } from "../session.ts";
import {
  type Config,
  emptyConfig,
  loadConfigIfAny,
  saveConfig,
} from "../settings/config.ts";
import { filled, refuseTokenInSettings } from "../settings/settings.ts";
import { EMPTY_DECISIONS_FILE } from "../sync/decisions.ts";
import type { Command, OptionValues } from "./command.ts";
import { describeSettings } from "./describe.ts";

const HELP = `Usage: prjsync config [options]

  -s, --set                Ask for the address, token, base and table. Enter
                           keeps what is there.
  --show                   Show the settings in use, without the token
  --reset                  Remove every setting

  --nocodb-url <url>       Save the NocoDB address
  --nocodb-token <token>   Save the NocoDB token. --set keeps it out of your shell's history.
  --base-name <name>       Save the name of the NocoDB base, shown by --show
  --table-id <id>          Save the table's ID
  --decisions-folder <folder>
                           Save the folder that holds ${DECISIONS_FILE}, where you keep
                           what to ignore or defer. Makes the file if it is missing.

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
    "decisions-folder": { type: "string" },
  },
  async run(session, values) {
    if (values.show) return showConfig(session);
    if (values.reset) return resetConfig(session);
    const given = readGiven(session, values);
    const hasGiven = Object.values(given).some((value) => value !== undefined);
    if (!values.set && !hasGiven) return session.report.result(HELP);

    const config = (await loadConfigIfAny(session.home)) ?? emptyConfig();
    const answers = values.set ? await askForMissing(given) : given;
    const changed = { ...config, ...withoutUndefined(answers) };
    refuseTokenInSettings(changed);
    await prepareDecisions(answers.decisionsFolder);
    await saveConfig(session.home, changed);
    session.report.result(`Saved the settings in ${session.home.folder}`);
  },
};

type Given = Pick<
  Config,
  "nocodbUrl" | "nocodbToken" | "projectName" | "tableId" | "decisionsFolder"
>;

function readGiven({ flags }: Session, values: OptionValues): Given {
  const text = (name: string) =>
    filled(`--${name}`, values[name] as string | undefined);
  const token = filled("--nocodb-token", flags["nocodb-token"]);
  return {
    nocodbUrl: filled("--nocodb-url", flags["nocodb-url"]),
    nocodbToken: token ? new Token(token) : undefined,
    projectName: text("base-name"),
    tableId: filled("--table-id", flags["table-id"]),
    decisionsFolder: text("decisions-folder"),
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
  const { decisionsFolder } = given;
  return { nocodbUrl, nocodbToken, projectName, tableId, decisionsFolder };
}

async function prepareDecisions(folder?: string): Promise<void> {
  if (folder === undefined) return;
  const decisions = await DecisionsFolder.open(folder);
  await decisions.createIfMissing(EMPTY_DECISIONS_FILE);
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

import type { ReplyFormat } from "./agent/render-reply.ts";
import { Failure } from "./failure.ts";
import type { Home } from "./home/home.ts";
import { NocoDb } from "./nocodb/nocodb.ts";
import { Table } from "./nocodb/table.ts";
import type { Report } from "./output/report.ts";
import { checkFieldsExist } from "./planning/mapping.ts";
import { type Config, loadConfig } from "./settings/config.ts";
import {
  resolveSettings,
  type SettingFlags,
  type Settings,
} from "./settings/settings.ts";
import { DecisionsFolder } from "./home/decisions-folder.ts";
import { basename } from "node:path";
import { RunRecords } from "./sync/run-records.ts";
import { TRIAL_TABLE } from "./trial.ts";
import { Things } from "./things/things.ts";

type DecisionsText = { folder: DecisionsFolder; file: string; text: string };
export type Mode = { isAgent: boolean; format: ReplyFormat };

export class Session {
  readonly home: Home;
  readonly report: Report;
  readonly flags: SettingFlags;
  readonly mode: Mode;

  constructor(home: Home, report: Report, flags: SettingFlags, mode: Mode) {
    this.home = home;
    this.report = report;
    this.flags = flags;
    this.mode = mode;
  }

  async loadSettings(): Promise<Settings> {
    return this.resolve(await loadConfig(this.home));
  }

  resolve(config: Config): Settings {
    return resolveSettings(this.flags, process.env, config);
  }

  async openTable(settings: Settings): Promise<Table> {
    const { nocodbUrl, nocodbToken, tableId, isTrial } = settings;
    if (!nocodbUrl) throw missing("NocoDB address", "--nocodb-url <url>");
    if (!nocodbToken) throw missing("NocoDB token", "--set");
    if (!tableId) throw missing("table ID", "--table-id <id>");
    const nocodb = new NocoDb(nocodbUrl, nocodbToken, (message) =>
      this.report.progress(message),
    );
    return Table.open(
      nocodb,
      tableId,
      isTrial ? { writesOnlyTo: TRIAL_TABLE } : {},
    );
  }

  async readDecisions({
    decisionsFolder,
    isTrial,
  }: Settings): Promise<DecisionsText> {
    if (!decisionsFolder)
      throw missing("decisions folder", "--decisions-folder <folder>");
    const decisions = await DecisionsFolder.open(decisionsFolder, { isTrial });
    const text = await decisions.read();
    if (text !== undefined)
      return { folder: decisions, file: decisions.file, text };
    throw new Failure(
      `There is no ${basename(decisions.file)} in ${decisions.folder}. Make it with \`prjsync config --decisions-folder <folder>\`.`,
    );
  }

  openRecords({ tableId = "", isTrial }: Settings): Promise<RunRecords> {
    return RunRecords.open(this.home, { table: tableId, isTrial });
  }

  openThings({ isTrial }: Pick<Settings, "isTrial">): Promise<Things> {
    return Things.open({
      isTrial,
      progress: (message) => this.report.progress(message),
    });
  }

  async openMappedTable(settings: Settings): Promise<Table> {
    const table = await this.openTable(settings);
    checkMappedFields(table, settings);
    return table;
  }
}

export function checkMappedFields(
  { title, fields }: Table,
  { fieldMappings }: Pick<Settings, "fieldMappings">,
): void {
  checkFieldsExist(title, fields, fieldMappings);
}

function missing(name: string, option: string): Failure {
  return new Failure(
    `The settings hold no ${name}. Set it with \`prjsync config ${option}\`.`,
  );
}

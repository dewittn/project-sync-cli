import { IS_RELEASE } from "../release.ts";
import type { Session } from "../session.ts";
import type { Settings } from "../settings/settings.ts";

const NOT_SET = "not set";

export function describeSettings(
  session: Session,
  settings: Settings,
): string[] {
  const { nocodbUrl, nocodbToken, projectName, tableId, fieldMappings } =
    settings;
  return [
    `Data:            ${IS_RELEASE ? "real data" : "test data, because this is not a release build"}`,
    `Home folder:     ${session.home.folder}`,
    `NocoDB address:  ${nocodbUrl ?? NOT_SET}`,
    `NocoDB token:    ${nocodbToken ? "set" : NOT_SET}`,
    `Base name:       ${projectName ?? NOT_SET}`,
    `Table ID:        ${tableId ?? NOT_SET}`,
    `Field mappings:  ${Object.keys(fieldMappings).length}`,
  ];
}

export async function describeConnection(
  session: Session,
  settings: Settings,
): Promise<string[]> {
  const table = await session.openMappedTable(settings);
  const records = await table.readAll();
  return [
    `Connected to ${settings.nocodbUrl}`,
    `Table "${table.title}": ${table.fields.length} fields, ${records.length} records`,
  ];
}

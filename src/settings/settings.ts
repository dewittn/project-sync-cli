import { Failure } from "../failure.ts";
import { Token } from "../nocodb/token.ts";
import type { Config, FieldMappings } from "./config.ts";

export type SettingFlags = {
  home?: string;
  "nocodb-url"?: string;
  "nocodb-token"?: string;
  "table-id"?: string;
};

export type Settings = {
  nocodbUrl?: string;
  nocodbToken?: Token;
  projectName?: string;
  tableId?: string;
  fieldMappings: FieldMappings;
};

type Environment = Record<string, string | undefined>;

const VARIABLES: Record<keyof SettingFlags, string> = {
  home: "PRJSYNC_HOME",
  "nocodb-url": "PRJSYNC_NOCODB_URL",
  "nocodb-token": "PRJSYNC_NOCODB_TOKEN",
  "table-id": "PRJSYNC_TABLE_ID",
};

export function givenValue(
  name: keyof SettingFlags,
  flags: SettingFlags,
  environment: Environment,
): string | undefined {
  const variable = VARIABLES[name];
  return (
    filled(`--${name}`, flags[name]) ?? filled(variable, environment[variable])
  );
}

export function resolveSettings(
  flags: SettingFlags,
  environment: Environment,
  config: Config,
): Settings {
  const token = givenValue("nocodb-token", flags, environment);
  return {
    nocodbUrl: givenValue("nocodb-url", flags, environment) ?? config.nocodbUrl,
    nocodbToken: token ? new Token(token) : config.nocodbToken,
    projectName: config.projectName,
    tableId: givenValue("table-id", flags, environment) ?? config.tableId,
    fieldMappings: config.fieldMappings,
  };
}

export function filled(name: string, value?: string): string | undefined {
  if (value === "") throw new Failure(`${name} is given but empty.`);
  return value;
}

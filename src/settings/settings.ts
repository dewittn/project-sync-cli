import { Failure } from "../failure.ts";
import { Token } from "../nocodb/token.ts";
import { IS_RELEASE } from "../release.ts";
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
  similarityThreshold: number;
  maxNewThingsProjects: number;
  newRoundStatus: string;
  decisionsFolder?: string;
  isTrial: boolean;
};

export const DEFAULT_SIMILARITY_THRESHOLD = 0.4;
export const DEFAULT_MAX_NEW_THINGS_PROJECTS = 5;
export const DEFAULT_NEW_ROUND_STATUS = "On Deck";

type Environment = Record<string, string | undefined>;

const PASTED_LENGTH = 8;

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
  const settings: Settings = {
    nocodbUrl: givenValue("nocodb-url", flags, environment) ?? config.nocodbUrl,
    nocodbToken: token ? new Token(token) : config.nocodbToken,
    projectName: config.projectName,
    tableId: givenValue("table-id", flags, environment) ?? config.tableId,
    fieldMappings: config.fieldMappings,
    similarityThreshold:
      config.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD,
    maxNewThingsProjects:
      config.maxNewThingsProjects ?? DEFAULT_MAX_NEW_THINGS_PROJECTS,
    newRoundStatus: config.newRoundStatus?.trim() ?? DEFAULT_NEW_ROUND_STATUS,
    decisionsFolder: config.decisionsFolder,
    isTrial: isTrial(config),
  };
  refuseTokenInSettings(settings);
  return settings;
}

export function isTrial({ trial = IS_RELEASE }: Config): boolean {
  return trial;
}

export function refuseTokenInSettings({
  nocodbToken,
  nocodbUrl = "",
  projectName = "",
  tableId = "",
  decisionsFolder = "",
  newRoundStatus = "",
}: Partial<Settings>): void {
  const shown = {
    "NocoDB address": nocodbUrl,
    "base name": projectName,
    "table ID": tableId,
    "decisions folder": decisionsFolder,
    newRoundStatus,
  };
  for (const [name, value] of Object.entries(shown))
    if (nocodbToken?.hasPieceIn(value, PASTED_LENGTH))
      throw new Failure(
        `The ${name} holds the token, or a part of it. Give the right ${name} with \`prjsync config\`.`,
      );
}

export function filled(name: string, value?: string): string | undefined {
  if (value === "") throw new Failure(`${name} is given but empty.`);
  return value;
}

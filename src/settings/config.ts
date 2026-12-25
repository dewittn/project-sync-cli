import { Failure } from "../failure.ts";
import type { Home } from "../home/home.ts";
import { Token } from "../nocodb/token.ts";

const CONFIG_FILE = "config.json";
const DROPPED_KEYS = ["syncDirection", "autoSync", "syncInterval", "tableName"];

export type FieldMappings = Record<string, string>;

export type Config = {
  nocodbUrl?: string;
  nocodbToken?: Token;
  projectName?: string;
  tableId?: string;
  fieldMappings: FieldMappings;
  similarityThreshold?: number;
  maxNewThingsProjects?: number;
  newRoundStatus?: string;
  decisionsFolder?: string;
  trial?: boolean;
  otherKeys: Record<string, unknown>;
};

export async function loadConfig(home: Home): Promise<Config> {
  const config = await loadConfigIfAny(home);
  if (config) return config;
  throw new Failure(
    `There is no ${CONFIG_FILE} in ${home.folder}. Make one with \`prjsync config --set\`.`,
  );
}

export async function loadConfigIfAny(home: Home): Promise<Config | undefined> {
  const text = await home.read(CONFIG_FILE);
  if (text === undefined) return undefined;
  const values = parse(text);
  if (values === undefined) throw unusable(home, "it is not valid JSON");
  if (!isObject(values)) throw unusable(home, "it does not hold an object");

  const {
    nocodbUrl,
    nocodbToken,
    projectName,
    tableId,
    fieldMappings = {},
    similarityThreshold,
    maxNewThingsProjects,
    newRoundStatus,
    decisionsFolder,
    trial,
    ...rest
  } = values;
  for (const [key, value] of Object.entries({
    nocodbUrl,
    nocodbToken,
    projectName,
    tableId,
    decisionsFolder,
  })) {
    if (value !== undefined && typeof value !== "string")
      throw unusable(home, `"${key}" is not text`);
  }
  if (!isMappings(fieldMappings))
    throw unusable(home, '"fieldMappings" does not map names to names');
  if (!isOptional(similarityThreshold, isThreshold))
    throw unusable(
      home,
      '"similarityThreshold" is not a number above 0 and up to 1',
    );
  if (!isOptional(maxNewThingsProjects, isCount))
    throw unusable(home, '"maxNewThingsProjects" is not a whole number');
  if (
    newRoundStatus !== undefined &&
    (typeof newRoundStatus !== "string" || newRoundStatus.trim() === "")
  )
    throw unusable(home, '"newRoundStatus" is not the name of a status');
  if (trial !== undefined && typeof trial !== "boolean")
    throw unusable(home, '"trial" is not true or false');

  return {
    nocodbUrl: nocodbUrl as string | undefined,
    nocodbToken: nocodbToken ? new Token(nocodbToken as string) : undefined,
    projectName: projectName as string | undefined,
    tableId: tableId as string | undefined,
    fieldMappings,
    similarityThreshold,
    maxNewThingsProjects,
    newRoundStatus,
    decisionsFolder: decisionsFolder as string | undefined,
    trial,
    otherKeys: Object.fromEntries(
      Object.entries(rest).filter(([key]) => !DROPPED_KEYS.includes(key)),
    ),
  };
}

export async function saveConfig(
  home: Home,
  { otherKeys, nocodbToken, ...known }: Config,
): Promise<void> {
  const values = {
    ...otherKeys,
    ...known,
    nocodbToken: nocodbToken?.reveal(),
  };
  await home.write(CONFIG_FILE, `${JSON.stringify(values, null, 2)}\n`);
}

export function emptyConfig(): Config {
  return { fieldMappings: {}, otherKeys: {} };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function unusable(home: Home, cause: string): Failure {
  return new Failure(
    `${CONFIG_FILE} in ${home.folder} cannot be used: ${cause}.`,
  );
}

function isOptional(
  value: unknown,
  isValid: (value: number) => boolean,
): value is number | undefined {
  return value === undefined || (typeof value === "number" && isValid(value));
}

function isThreshold(value: number): boolean {
  return value > 0 && value <= 1;
}

function isCount(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMappings(value: unknown): value is FieldMappings {
  return (
    isObject(value) &&
    Object.values(value).every((property) => typeof property === "string")
  );
}

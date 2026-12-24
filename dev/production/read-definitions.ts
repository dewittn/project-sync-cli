import { mkdir, writeFile } from "node:fs/promises";
import { toDefinitions } from "../definitions/definitions.ts";
import { DEFINITIONS_FILE, DEV_DATA } from "../paths.ts";
import { getTable } from "./get-table.ts";

try {
  await saveDefinitions(process.argv[2] ?? DEFINITIONS_FILE);
} catch (error) {
  console.error(`The definitions were not saved: ${(error as Error).message}`);
  process.exitCode = 1;
}

async function saveDefinitions(file: string): Promise<void> {
  const address = fromEnvironment("PRJSYNC_READ_URL");
  const token = fromEnvironment("PRJSYNC_READ_TOKEN");
  const tableId = fromEnvironment("PRJSYNC_READ_TABLE_ID");
  const definitions = toDefinitions(
    await getTable(address, token, tableId),
    "NocoDB API",
  );
  await mkdir(DEV_DATA, { recursive: true });
  await writeFile(file, `${JSON.stringify(definitions, null, 2)}\n`);
  console.log(`Saved ${definitions.fields.length} fields to ${file}`);
}

function fromEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`The environment variable ${name} is not set.`);
  return value;
}

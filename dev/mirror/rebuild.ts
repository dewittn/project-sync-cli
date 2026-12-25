import { hasSameFields, toDefinitions } from "../definitions/definitions.ts";
import {
  CONNECTION_FILE,
  DEFINITIONS_FILE,
  EXPORT_FILE,
  TEST_DECISIONS,
  TEST_HOME,
} from "../paths.ts";
import { mkdir } from "node:fs/promises";
import { DecisionsFolder } from "../../src/home/decisions-folder.ts";
import { EMPTY_DECISIONS_FILE } from "../../src/sync/decisions.ts";
import { Home } from "../../src/home/home.ts";
import { Token } from "../../src/nocodb/token.ts";
import { saveConfig } from "../../src/settings/config.ts";
import { listedRecords } from "../scenarios/scenarios.ts";
import {
  deleteConnection,
  toConnection,
  writeConnection,
} from "./connection.ts";
import { deleteInstance, LOCAL_URL, startInstance } from "./instance.ts";
import { LocalNocoDb } from "./local-nocodb.ts";
import { loadDefinitions, loadExport, toMirrorRecords } from "./records.ts";

const definitionsFile =
  process.env.PRJSYNC_DEFINITIONS_FILE ?? DEFINITIONS_FILE;
const TEST_MAPPINGS = {
  "Project Name": "title",
  "Things UUID": "id",
  Goal: "notes",
  Area: "area",
  Status: "status",
};
const exportFile = process.env.PRJSYNC_EXPORT_FILE ?? EXPORT_FILE;

try {
  await rebuild();
} catch (error) {
  console.error(`The rebuild stopped: ${(error as Error).message}`);
  process.exitCode = 1;
}

async function rebuild(): Promise<void> {
  const definitions = await loadDefinitions(definitionsFile);
  const exported = await loadExport(exportFile, definitions);
  const scenarios = toMirrorRecords(listedRecords(), definitions);

  await deleteInstance();
  await deleteConnection(CONNECTION_FILE);
  await startInstance();

  const { client, login } = await LocalNocoDb.signUp(LOCAL_URL);
  const access = await client.createProjects(definitions);
  const built = toDefinitions(
    await client.getTable(access.tableId),
    "local NocoDB",
  );
  if (!hasSameFields(built, definitions)) {
    throw new Error(
      "The fields of the new table differ from the definitions file.",
    );
  }

  const records = [...exported, ...scenarios];
  await client.insertRecords(access.tableId, records);
  const { length: count } = await client.listRecords(access.tableId);
  if (count !== records.length)
    throw new Error(`The table holds ${count} records, not ${records.length}.`);

  await writeConnection(
    CONNECTION_FILE,
    toConnection(LOCAL_URL, login, access),
  );
  await mkdir(TEST_DECISIONS, { recursive: true });
  const decisions = await DecisionsFolder.open(TEST_DECISIONS, {
    isTrial: false,
  });
  await decisions.createIfMissing(EMPTY_DECISIONS_FILE);
  await saveConfig(await Home.open(TEST_HOME), {
    nocodbUrl: LOCAL_URL,
    nocodbToken: new Token(access.token),
    tableId: access.tableId,
    fieldMappings: TEST_MAPPINGS,
    decisionsFolder: TEST_DECISIONS,
    otherKeys: {},
  });
  console.log(`Definitions: ${definitions.source}`);
  console.log(`Fields: ${built.fields.length}`);
  console.log(
    `Records: ${count} (${exported.length} from the export, ${scenarios.length} from the scenarios)`,
  );
  console.log(`Connection details: ${CONNECTION_FILE}`);
  console.log(`Config of the test home folder: ${TEST_HOME}`);
}

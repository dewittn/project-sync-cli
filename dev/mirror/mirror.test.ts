import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  hasSameFields,
  sortByTitle,
  type TableDefinitions,
  TYPES_SET_BY_NOCODB,
  toDefinitions,
} from "../definitions/definitions.ts";
import {
  CONNECTION_FILE,
  DEFINITIONS_FILE,
  EXPORT_FILE,
  REPO_ROOT,
} from "../paths.ts";
import { withScratchDir } from "../scratch-dir.ts";
import { listedRecords } from "../scenarios/scenarios.ts";
import { type Connection, readConnection } from "./connection.ts";
import { startInstance, stopInstance } from "./instance.ts";
import { LocalNocoDb } from "./local-nocodb.ts";
import { loadDefinitions, type MirrorRecord } from "./records.ts";

const STEP_LIMIT_MS = 150_000;
const MCP_LIMIT_MS = 10_000;
const READ_DEFINITIONS = join(REPO_ROOT, "dev/production/read-definitions.ts");

type State = {
  fields: TableDefinitions;
  records: MirrorRecord[];
  tables: string[];
};

async function runScript(
  script: string,
  args: string[] = [],
  env: Record<string, string> = {},
): Promise<void> {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", script, ...args],
    {
      env: { ...process.env, ...env },
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  const errorText = await new Response(child.stderr).text();
  if ((await child.exited) !== 0) throw new Error(errorText);
}

function openWithToken({
  PRJSYNC_LOCAL_URL,
  PRJSYNC_LOCAL_TOKEN,
}: Connection): LocalNocoDb {
  return new LocalNocoDb(PRJSYNC_LOCAL_URL, {
    "xc-token": PRJSYNC_LOCAL_TOKEN,
  });
}

async function rebuildAndRead(): Promise<State> {
  await runScript(join(REPO_ROOT, "dev/mirror/rebuild.ts"));
  const connection = await readConnection(CONNECTION_FILE);
  const client = openWithToken(connection);
  return {
    fields: toDefinitions(
      await client.getTable(connection.PRJSYNC_LOCAL_TABLE_ID),
      "local",
    ),
    records: await client.listRecords(connection.PRJSYNC_LOCAL_TABLE_ID),
    tables: await client.listTableNames(),
  };
}

function comparable(record: object, { fields }: TableDefinitions): object {
  const kept = fields.filter(({ type }) => !TYPES_SET_BY_NOCODB.includes(type));
  const values = record as MirrorRecord;
  return Object.fromEntries(
    kept.map(({ title, type }) => {
      const value = values[title] ?? null;
      return [
        title,
        type === "Decimal" && value !== null ? Number(value) : value,
      ];
    }),
  );
}

async function callMcp(
  connection: Connection,
  name: string,
  args: object,
): Promise<string> {
  const settings = (
    await Bun.file(join(REPO_ROOT, ".mcp.json")).text()
  ).replace(
    /\$\{(\w+)\}/g,
    (_, variable: string) => connection[variable as keyof Connection],
  );
  const { url, headers } = JSON.parse(settings).mcpServers["nocodb-local"];
  const response = await fetch(url, {
    proxy: false,
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
    signal: AbortSignal.timeout(MCP_LIMIT_MS),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text);
  const data = text.split("\n").find((line) => line.startsWith("data: "));
  const { result } = JSON.parse(data!.slice("data: ".length));
  if (result.isError) throw new Error(result.content[0].text);
  return result.content[0].text;
}

describe.skipIf(!process.env.PRJSYNC_MIRROR_TESTS)("the local NocoDB", () => {
  let first: State;
  let second: State;
  let definitions: TableDefinitions;
  let connection: Connection;

  beforeAll(async () => {
    definitions = await loadDefinitions(DEFINITIONS_FILE);
    first = await rebuildAndRead();
    second = await rebuildAndRead();
    connection = await readConnection(CONNECTION_FILE);
  }, STEP_LIMIT_MS);

  test("two rebuilds end in the same state", () => {
    expect(second.fields).toEqual(first.fields);
    expect(second.tables).toEqual(["Projects"]);
    const comparableRecords = ({ records }: State) =>
      records.map((record) => ({
        Id: record.Id,
        ...comparable(record, definitions),
      }));
    expect(
      Bun.deepEquals(comparableRecords(second), comparableRecords(first)),
    ).toBeTrue();
  });

  test("the table holds the export's records and the scenarios' records on top", async () => {
    const listed = [
      ...((await Bun.file(EXPORT_FILE).json()) as object[]),
      ...listedRecords(),
    ];
    const expected = listed.map((record) => comparable(record, definitions));
    const actual = second.records.map((record) =>
      comparable(record, definitions),
    );
    expect(actual.length).toBe(expected.length);
    expect(
      actual.findIndex(
        (record, index) => !Bun.deepEquals(record, expected[index]),
      ),
    ).toBe(-1);
  });

  test("the definitions script gives back what the instance was built from", async () => {
    await withScratchDir(async (dir) => {
      const file = join(dir, "definitions.json");
      await runScript(READ_DEFINITIONS, [file], {
        PRJSYNC_READ_URL: connection.PRJSYNC_LOCAL_URL,
        PRJSYNC_READ_TOKEN: connection.PRJSYNC_LOCAL_TOKEN,
        PRJSYNC_READ_TABLE_ID: connection.PRJSYNC_LOCAL_TABLE_ID,
      });
      const read = await loadDefinitions(file);
      expect(hasSameFields(read, definitions)).toBeTrue();
      expect(sortByTitle(read.fields)).toEqual(sortByTitle(definitions.fields));
    });
  });

  test("a record changed through the MCP reads back through the REST API", async () => {
    const tableId = connection.PRJSYNC_LOCAL_TABLE_ID;
    const { Id: id, Goal: goal } = second.records.at(-1)!;
    expect(await callMcp(connection, "getTablesList", {})).toContain(tableId);
    const update = (Goal: unknown) =>
      callMcp(connection, "updateRecords", {
        tableId,
        records: [{ id, fields: { Goal } }],
      });
    await update("Changed through the MCP");
    expect(
      (await openWithToken(connection).listRecords(tableId)).at(-1)!.Goal,
    ).toBe("Changed through the MCP");
    await update(goal);
    expect(
      (await openWithToken(connection).listRecords(tableId)).at(-1)!.Goal,
    ).toBe(goal as string);
  });

  test(
    "an MCP call fails while the instance is stopped, and works after a start",
    async () => {
      await stopInstance();
      try {
        await expect(callMcp(connection, "whoami", {})).rejects.toThrow(
          "Unable to connect",
        );
      } finally {
        await startInstance();
      }
      expect(await callMcp(connection, "whoami", {})).toContain(
        connection.PRJSYNC_LOCAL_BASE_ID,
      );
    },
    STEP_LIMIT_MS,
  );
});

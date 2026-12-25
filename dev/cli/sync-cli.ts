import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DECISIONS_FILE,
  TRIAL_DECISIONS_FILE,
} from "../../src/home/decisions-folder.ts";
import { TRIAL_TABLE } from "../../src/trial.ts";
import type { FieldDefinition } from "../definitions/definitions.ts";
import { openTestNocoDb, type TestNocoDb } from "../nocodb/test-nocodb.ts";
import { FIELD_MAPPINGS } from "../planning/planning-data.ts";
import { listedRecords } from "../scenarios/scenarios.ts";
import type { FakeThingsData } from "../things/fake-data.ts";
import { type TestCli, withTestCli, writeConfig } from "./test-cli.ts";

export type SyncCli = TestCli & {
  nocodb: TestNocoDb;
  decisions: string;
  thingsFile: string;
  projects: () => Promise<FakeThingsData["items"]>;
  rows: () => Promise<Record<string, unknown>[]>;
  written: () => number;
  start: (
    args?: string[],
    stderr?: "ignore" | "pipe",
  ) => ReturnType<typeof Bun.spawn>;
};

type Options = {
  overrides?: object;
  records?: object[];
  fields?: FieldDefinition[];
  isTrial?: boolean;
  tableName?: string;
};

export async function withSyncCli(
  work: (cli: SyncCli) => Promise<void>,
  {
    overrides = {},
    records = listedRecords(),
    fields,
    isTrial = false,
    tableName = isTrial ? TRIAL_TABLE : undefined,
  }: Options = {},
): Promise<void> {
  const nocodb = await openTestNocoDb(records, fields, tableName);
  try {
    await withTestCli(async (cli) => {
      const { testHome, checkout, source, userHome, dir } = cli;
      const folder = join(testHome, "decisions");
      await writeConfig(testHome, {
        nocodbUrl: nocodb.address,
        nocodbToken: nocodb.token,
        tableId: nocodb.tableId,
        fieldMappings: FIELD_MAPPINGS,
        ...(isTrial ? { trial: true } : {}),
      });
      await mkdir(folder);
      const made = await cli.run(["config", "--decisions-folder", folder]);
      if (made.exitCode) throw new Error(made.stderr);
      if (Object.keys(overrides).length) {
        const file = join(testHome, "config.json");
        const saved = JSON.parse(await readFile(file, "utf8")) as object;
        await writeFile(file, JSON.stringify({ ...saved, ...overrides }));
      }
      const thingsFile = join(checkout, "dev-data/fake-things.json");
      await work({
        ...cli,
        nocodb,
        decisions: join(
          folder,
          isTrial ? TRIAL_DECISIONS_FILE : DECISIONS_FILE,
        ),
        thingsFile,
        projects: async () => {
          const data = (await Bun.file(thingsFile).json()) as FakeThingsData;
          return data.items.filter(({ type }) => type === "project");
        },
        rows: async () => {
          const response = await fetch(
            `${nocodb.address}/api/v2/tables/${nocodb.tableId}/records?limit=100`,
            { headers: { "xc-token": nocodb.token }, proxy: false },
          );
          const { list } = (await response.json()) as {
            list: Record<string, unknown>[];
          };
          return list;
        },
        written: () =>
          nocodb.seen.filter(({ method }) => method !== "GET").length,
        start: (args = [], stderr = "ignore") =>
          Bun.spawn([...source, "sync", ...args], {
            env: { PATH: process.env.PATH, HOME: userHome },
            cwd: dir,
            detached: true,
            stdin: "ignore",
            stdout: "ignore",
            stderr,
          }),
      });
    });
  } finally {
    await nocodb.close();
  }
}

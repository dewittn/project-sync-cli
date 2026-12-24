import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  type TestCli,
  withTestCli,
  writeConfig,
} from "../../dev/cli/test-cli.ts";
import {
  openTestNocoDb,
  type TestNocoDb,
  unusedAddress,
} from "../../dev/nocodb/test-nocodb.ts";
import { FIELD_MAPPINGS } from "../../dev/planning/planning-data.ts";
import { listedRecords, SCENARIOS } from "../../dev/scenarios/scenarios.ts";
import type { FakeThingsData } from "../../dev/things/fake-data.ts";
import { DECISIONS_FILE } from "../home/decisions-folder.ts";

const EXACT = SCENARIOS[0]!.things[0]!.id;
const RECORD_FILES = [
  "issues.jsonl",
  "journal.jsonl",
  "merges.jsonl",
  "runs.jsonl",
  "synced-texts.jsonl",
];

type SyncCli = TestCli & {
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

async function withSyncCli(
  work: (cli: SyncCli) => Promise<void>,
  overrides: object = {},
): Promise<void> {
  const nocodb = await openTestNocoDb(listedRecords());
  try {
    await withTestCli(async (cli) => {
      const { testHome, checkout, source, userHome, dir } = cli;
      const folder = join(testHome, "decisions");
      await writeConfig(testHome, {
        nocodbUrl: nocodb.address,
        nocodbToken: nocodb.token,
        tableId: nocodb.tableId,
        fieldMappings: FIELD_MAPPINGS,
      });
      await mkdir(folder);
      const made = await cli.run(["config", "--decisions-folder", folder]);
      expect(made).toMatchObject({ exitCode: 0, stderr: "" });
      if (Object.keys(overrides).length) {
        const file = join(testHome, "config.json");
        const saved = JSON.parse(await readFile(file, "utf8")) as object;
        await writeFile(file, JSON.stringify({ ...saved, ...overrides }));
      }
      const thingsFile = join(checkout, "dev-data/fake-things.json");
      await work({
        ...cli,
        nocodb,
        decisions: join(folder, DECISIONS_FILE),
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

async function filesIn(folder: string): Promise<Record<string, string>> {
  const names = await readdir(folder, { recursive: true });
  const files: Record<string, string> = {};
  for (const name of names.toSorted())
    if ((await stat(join(folder, name))).isFile())
      files[name] = await readFile(join(folder, name), "utf8");
  return files;
}

test.concurrent(
  "No terminal: sync prints a summary and the open issues and nothing else. Issues are left open: the exit code is zero. Asking for the status: it describes the last run",
  async () => {
    await withSyncCli(async ({ run, testHome, nocodb, written }) => {
      const { exitCode, stdout, stderr } = await run(["sync"]);
      expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
      const lines = stdout.split("\n");
      expect(lines[0]).toBe(
        "Sync finished. Projects: 1 updated, 1 linked to a record, 5 added to NocoDB, 1 added to Things",
      );
      expect(stdout).toContain("\nOpen issues: 3\n");
      expect(stdout).toContain(`\n    Key: notes_merged:${EXACT}:1:`);
      expect(lines).toHaveLength(3 + 3 * 2 + 1);

      for (const name of RECORD_FILES)
        expect((await stat(join(testHome, name))).mode & 0o777).toBe(0o600);

      const status = await run(["status"]);
      expect(status.stdout).toMatch(/\nLast sync: {7}\d{4}-\d\d-\d\dT/);
      expect(status.stdout).toContain("5 added to NocoDB");
      expect(status.stdout).toContain("\nOpen issues: 3\n");

      const { "config.json": _config, ...kept } = await filesIn(testHome);
      expect(JSON.stringify(kept)).not.toContain(nocodb.token);

      const before = written();
      const again = await run(["sync", "--verbose"]);
      expect(again.stdout).toStartWith(
        "Sync finished. Projects: 8 unchanged\n",
      );
      expect(again.stderr).toContain("GET ");
      expect(again.stderr).not.toContain(nocodb.token);
      expect(written()).toBe(before);
    });
  },
  30_000,
);

test.concurrent(
  "A dry run finishes: NocoDB, Things and the stored records are unchanged",
  async () => {
    await withSyncCli(async ({ run, testHome, thingsFile, written }) => {
      const before = await filesIn(testHome);
      const { exitCode, stdout } = await run(["sync", "--dry-run"]);
      expect(exitCode).toBe(0);
      expect(stdout).toStartWith(
        "Dry run, nothing was changed. Projects: 1 up",
      );
      expect(stdout).toContain("\nChanges: 15\n");
      expect(stdout).toContain(
        '\n  Write the lighthouse field guide\n    NocoDB: Project Name: "Lighthouse notes" → "Write the lighthouse field guide"\n',
      );
      expect(await filesIn(testHome)).toEqual(before);
      expect(await Bun.file(thingsFile).exists()).toBeFalse();
      expect(written()).toBe(0);
      expect((await run(["status"])).stdout).toContain(
        "Last sync:       never",
      );
    });
  },
  30_000,
);

test.concurrent(
  "A second run starts: it stops and says so, and a lock left by a killed run blocks nothing",
  async () => {
    await withSyncCli(
      async ({ run, start, nocodb, rows, projects, written }) => {
        const reached = Promise.withResolvers<void>();
        nocodb.gate = async (stage, { method }) => {
          if (stage !== "after" || method !== "POST") return;
          reached.resolve();
          await new Promise(() => {});
        };
        const first = start();
        await reached.promise;
        const before = written();
        const second = await run(["sync"]);
        expect(second).toMatchObject({ exitCode: 1, stdout: "" });
        expect(second.stderr).toMatch(
          /^Error: Another sync is in progress, started \S+ by process \d+\. This one changed nothing\.\n$/,
        );
        expect(second.stderr).toContain(`process ${first.pid}.`);
        expect(written()).toBe(before);
        expect((await run(["status"])).stdout).toContain(
          "It has not finished.",
        );

        first.kill("SIGKILL");
        await first.exited;
        nocodb.gate = async () => {};
        expect(await run(["sync"])).toMatchObject({ exitCode: 0, stderr: "" });
        expect(await rows()).toHaveLength(9);
        expect(await projects()).toHaveLength(14);
      },
    );
  },
  30_000,
);

test.concurrent(
  "A run is killed again and again with SIGKILL: the end is one record per project and one project per record",
  async () => {
    await withSyncCli(async ({ run, start, nocodb, rows, projects }) => {
      for (const [stage, method, skipped] of [
        ["before", "POST", 0],
        ["after", "POST", 1],
        ["after", "PATCH", 0],
        ["before", "PATCH", 1],
        ["after", "PATCH", 1],
      ] as const) {
        const reached = Promise.withResolvers<void>();
        let count = 0;
        nocodb.gate = async (at, request) => {
          if (at !== stage || request.method !== method) return;
          if (count++ < skipped) return;
          reached.resolve();
          await new Promise(() => {});
        };
        const child = start();
        await Promise.race([reached.promise, child.exited]);
        child.kill("SIGKILL");
        await child.exited;
      }
      nocodb.gate = async () => {};
      expect((await run(["sync"])).stdout).toContain("\nOpen issues: 3\n");
      const found = await rows();
      expect(found).toHaveLength(9);
      const uuids = found.map((row) => row["Things UUID"]).filter(Boolean);
      expect(new Set(uuids).size).toBe(8);
      expect(await projects()).toHaveLength(14);
      expect(found[0]!.Goal).toBe("Six boards and a tin roof.\n\nSix boards.");
      expect((await run(["sync"])).stdout).toStartWith(
        "Sync finished. Projects: 8 unchanged\n",
      );
    });
  },
  60_000,
);

test.concurrent(
  "The run stops after some changes: it says how many were made and that the next run finishes the rest",
  async () => {
    const said =
      /2 changes were made before that, 1 more may have been made, and the next sync finishes the rest\.\n/;
    for (const signal of ["SIGINT", "SIGTERM"] as const)
      await withSyncCli(async ({ run, start, nocodb, ...cli }) => {
        const child = start([], "pipe");
        let count = 0;
        nocodb.gate = async (stage, { method }) => {
          if (stage !== "before" || method === "GET") return;
          if (++count === 1)
            return Response.json({ msg: "no" }, { status: 400 });
          if (count === 2) return new Response("{}", { status: 500 });
          if (count === 4) child.kill(signal);
        };
        const output = await new Response(
          child.stderr as ReadableStream,
        ).text();
        expect(await child.exited).toBe(1);
        expect(output).toStartWith("Stopping after the project in progress.\n");
        const journal = await readFile(
          join(cli.testHome, "journal.jsonl"),
          "utf8",
        );
        const made = journal.match(/"written":"yes"/g)!.length;
        expect(journal.match(/"written":"maybe"/g)).toHaveLength(1);
        expect(journal.match(/"written":"no"/g)).toHaveLength(1);
        expect(output).toContain(
          `\nError: The sync was stopped. ${made} changes were made before that, 1 more may have been made, and the next sync finishes the rest.\n`,
        );
        const { stdout } = await run(["status"]);
        expect(stdout).toContain("It stopped:      The sync was stopped.");
        for (const text of [output, stdout]) {
          expect(text).toContain("\nFailed before it stopped: 2\n");
          expect(text).toContain("HTTP 400");
        }
        nocodb.gate = async () => {};
        expect(await run(["sync"])).toMatchObject({ exitCode: 0, stderr: "" });
        expect(await cli.rows()).toHaveLength(9);
        expect(await cli.projects()).toHaveLength(14);
      });
    await withSyncCli(async ({ run, nocodb, rows, testHome }) => {
      const journal = join(testHome, "journal.jsonl");
      let count = 0;
      nocodb.gate = async (stage, { method }) => {
        if (stage !== "before" || method === "GET" || ++count !== 2) return;
        await chmod(journal, 0o400);
      };
      const { exitCode, stdout, stderr } = await run(["sync"]);
      expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
      expect(stderr).toContain("its records could not be written");
      expect(stderr).toMatch(said);
      await chmod(journal, 0o600);
      expect(await run(["sync"])).toMatchObject({ exitCode: 0, stderr: "" });
      expect(await rows()).toHaveLength(9);
    });
  },
  30_000,
);

test.concurrent(
  "One project only, and without the status sync",
  async () => {
    await withSyncCli(async ({ run, rows }) => {
      const args = ["sync", "--no-status-sync", "--uuid", EXACT];
      const { stdout } = await run(args);
      expect(stdout).toStartWith("Sync finished. Projects: 1 linked");
      expect(stdout).toContain("\nOpen issues: 1\n");
      expect(await rows()).toHaveLength(4);
      expect((await run(["status"])).stdout).toContain(
        ` (only ${EXACT}, without the status sync)\n`,
      );
      const unknown = await run(["sync", "--uuid", "PGone"]);
      expect(unknown.exitCode).toBe(1);
      expect(unknown.stderr).toContain("Things has no project with the UUID");
      expect((await run(["status"])).stdout).toContain("It stopped:");
    });
  },
  30_000,
);

test.concurrent(
  "A source cannot be reached: a non-zero exit code, one line saying which, and nothing changed",
  async () => {
    const nocodbUrl = await unusedAddress();
    await withSyncCli(
      async ({ run }) => {
        const { exitCode, stdout, stderr } = await run(["sync"]);
        expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
        expect(stderr).toMatch(/^Error: NocoDB could not be read, [^\n]+\n$/);
      },
      { nocodbUrl },
    );
    await withSyncCli(async ({ run, thingsFile, written }) => {
      await writeFile(thingsFile, "{ broken");
      const { exitCode, stdout, stderr } = await run(["sync"]);
      expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
      expect(stderr).toMatch(/^Error: Things could not be read, [^\n]+\n$/);
      expect(written()).toBe(0);
    });
  },
  30_000,
);

test.concurrent(
  "a mistake in the decisions file stops the run and names the line, and the file is never overwritten",
  async () => {
    await withSyncCli(async ({ run, decisions, testHome, written }) => {
      const text = "## Ignored projects\n- the kite one\n";
      await writeFile(decisions, text);
      const { exitCode, stderr } = await run(["sync"]);
      expect(exitCode).toBe(1);
      expect(stderr).toContain(`Line 2 of ${decisions} cannot be used`);
      const folder = join(testHome, "decisions");
      await run(["config", "--decisions-folder", folder]);
      expect(await readFile(decisions, "utf8")).toBe(text);

      await writeFile(decisions, `## Ignored projects\n- ${EXACT} | done\n`);
      const { stdout } = await run(["sync", "--dry-run"]);
      expect(stdout).not.toContain(EXACT);

      await rm(decisions);
      const missing = await run(["sync"]);
      expect(missing.stderr).toContain(`There is no ${DECISIONS_FILE} in`);
      expect(missing.stderr).toContain("prjsync config --decisions-folder");
      expect(written()).toBe(0);
    });
  },
  30_000,
);

test.concurrent(
  "without a decisions folder the command says how to set it",
  async () => {
    await withSyncCli(
      async ({ run, written }) => {
        for (const args of [["sync"], ["sync", "--dry-run"]]) {
          const { exitCode, stderr } = await run(args);
          expect(exitCode).toBe(1);
          expect(stderr).toContain(
            "Set it with `prjsync config --decisions-folder <folder>`",
          );
        }
        expect(written()).toBe(0);
      },
      { decisionsFolder: undefined },
    );
  },
  30_000,
);

test.concurrent(
  "a token in the decisions file or in --uuid is refused and not kept",
  async () => {
    await withSyncCli(async ({ run, decisions, testHome, nocodb, written }) => {
      const { token } = nocodb;
      const uuid = await run(["sync", "--uuid", token]);
      await writeFile(
        decisions,
        `## Deferred issues\n- unmatched_project:P1 | ${token}?\n`,
      );
      const deferred = await run(["sync"]);
      for (const { exitCode, stderr } of [uuid, deferred]) {
        expect(exitCode).toBe(1);
        expect(stderr).toContain("the NocoDB token");
        expect(stderr).not.toContain(token);
      }
      expect(written()).toBe(0);
      await rm(decisions);
      const { "config.json": _config, ...kept } = await filesIn(testHome);
      expect(JSON.stringify(kept)).not.toContain(token);
    });
  },
  30_000,
);

test.concurrent(
  "a config made with map --auto syncs",
  async () => {
    await withSyncCli(
      async ({ run }) => {
        const without = await run(["sync"]);
        expect(without.exitCode).toBe(1);
        expect(without.stderr).toContain("prjsync map --add");
        expect((await run(["map", "--auto"])).exitCode).toBe(0);
        expect(await run(["sync"])).toMatchObject({ exitCode: 0, stderr: "" });
      },
      { fieldMappings: {} },
    );
  },
  30_000,
);

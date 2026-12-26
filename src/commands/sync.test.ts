import { expect, test } from "bun:test";
import {
  chmod,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  refuseOneRecord,
  withEveryIssueCli,
} from "../../dev/cli/every-issue-cli.ts";
import { Pty } from "../../dev/cli/pty.ts";
import { withSyncCli } from "../../dev/cli/sync-cli.ts";
import { readLog } from "../../dev/cli/test-cli.ts";
import { unusedAddress } from "../../dev/nocodb/test-nocodb.ts";
import { SCENARIOS } from "../../dev/scenarios/scenarios.ts";
import { NAMES } from "../../dev/sync/every-issue.ts";
import { fillThings, project, SYNC_FIELDS } from "../../dev/sync/test-sync.ts";
import { buildFakeThingsData } from "../../dev/things/fake-data.ts";
import { DECISIONS_FILE } from "../home/decisions-folder.ts";

const EXACT = SCENARIOS[0]!.things[0]!.id;
const RECORD_FILES = [
  "issue-ids.jsonl",
  "issues.jsonl",
  "journal.jsonl",
  "merges.jsonl",
  "runs.jsonl",
  "synced-texts.jsonl",
];

async function filesIn(folder: string): Promise<Record<string, string>> {
  const names = await readdir(folder, { recursive: true });
  const files: Record<string, string> = {};
  for (const name of names.toSorted())
    if ((await stat(join(folder, name))).isFile())
      files[name] = await readFile(join(folder, name), "utf8");
  return files;
}

test.concurrent(
  "No terminal: sync asks nothing and exits after the summary. Issues are left open: the exit code is zero. Asking for the status: it describes the last run",
  async () => {
    await withSyncCli(async ({ run, testHome, nocodb, written }) => {
      const { exitCode, stdout, stderr } = await run(["sync"]);
      expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
      const lines = stdout.split("\n");
      expect(lines[0]).toBe(
        "Sync finished. Projects: 1 updated, 1 linked to a record, 5 added to NocoDB, 1 added to Things",
      );
      expect(lines.slice(-3)).toEqual([
        "Waiting for you: 3",
        "Run `prjsync review` to go through them.",
        "",
      ]);
      expect(stdout).not.toContain("Key:");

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
      expect(again.stdout).toContain(`\n    Key: notes_merged:${EXACT}:1:`);
      expect(again.stderr).toContain("GET ");
      expect(again.stderr).not.toContain(nocodb.token);
      expect(written()).toBe(before);
    });
  },
  300_000,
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
  300_000,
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
  300_000,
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
      expect((await run(["sync"])).stdout).toContain("\nWaiting for you: 3\n");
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
  300_000,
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
  300_000,
);

test.concurrent(
  "Ctrl-C, which a terminal sends to the whole group, leaves Things running until the project in progress is finished",
  async () => {
    await withSyncCli(async (cli) => {
      const child = cli.start([], "pipe");
      let isStopped = false;
      cli.nocodb.gate = async (stage, { method, body }) => {
        const isIt = JSON.stringify(body ?? "").includes("Six boards.");
        if (isStopped || stage !== "before" || method !== "PATCH" || !isIt)
          return;
        isStopped = true;
        process.kill(-child.pid, "SIGINT");
        await Bun.sleep(200);
      };
      const said = await new Response(child.stderr as ReadableStream).text();
      expect(await child.exited).toBe(1);
      expect(said).toStartWith("Stopping after the project in progress.\n");
      expect(said).toContain("Error: The sync was stopped.");
      expect(said).not.toContain("Failed before it stopped");
      const journal = await readFile(
        join(cli.testHome, "journal.jsonl"),
        "utf8",
      );
      expect(journal).toMatch(/"side":"things"/);
      expect(journal).not.toMatch(/"written":"(maybe|no)"/);
    });
  },
  300_000,
);

test.concurrent(
  "a second Ctrl-C ends the sync at once, and one during the last reading asks nothing",
  async () => {
    await withSyncCli(async ({ start, nocodb }) => {
      const reached = Promise.withResolvers<void>();
      nocodb.gate = async (stage, { method }) => {
        if (stage !== "before" || method === "GET") return;
        reached.resolve();
        await new Promise(() => {});
      };
      const child = start([], "pipe");
      await reached.promise;
      child.kill("SIGINT");
      const reader = (child.stderr as ReadableStream).getReader();
      const { value } = await reader.read();
      expect(new TextDecoder().decode(value as Uint8Array)).toStartWith(
        "Stopping after the project in progress.",
      );
      child.kill("SIGINT");
      await child.exited;
      expect(child.signalCode).toBe("SIGINT");
    });
    await withEveryIssueCli(async (cli) => {
      const runs = join(cli.testHome, "runs.jsonl");
      const pty = new Pty(cli);
      let isAsked = false;
      cli.nocodb.gate = async () => {
        if (isAsked || !(await Bun.file(runs).exists())) return;
        if (!(await readFile(runs, "utf8")).includes('"event":"finished"'))
          return;
        isAsked = true;
        child.kill("SIGINT");
        await pty.see("Stopping after");
      };
      const child = pty.start(["sync"]);
      expect(await child.exited).toBe(0);
      expect(isAsked).toBeTrue();
      expect(pty.screen).toContain("Sync finished.");
      expect(pty.screen).toContain("Run `prjsync review` to go through them.");
      expect(pty.screen).not.toContain("Do you want to go through them now?");
      pty.close();
    });
  },
  300_000,
);

test.concurrent(
  "the Things server has a group of its own, and ends when prjsync is killed",
  async () => {
    await withSyncCli(async ({ start, nocodb }) => {
      const reached = Promise.withResolvers<void>();
      nocodb.gate = async (stage, { method }) => {
        if (stage !== "before" || method === "GET") return;
        reached.resolve();
        await new Promise(() => {});
      };
      const child = start();
      await reached.promise;
      const ask = (command: string[]) =>
        Bun.spawnSync(command).stdout.toString().trim();
      const server = ask(["/usr/bin/pgrep", "-P", String(child.pid)]);
      expect(server).toMatch(/^\d+$/);
      const group = () => ask(["/usr/bin/pgrep", "-g", server]);
      expect(group()).toBe(server);
      child.kill("SIGKILL");
      await child.exited;
      const deadline = Date.now() + 20_000;
      while (group() && Date.now() < deadline) await Bun.sleep(20);
      expect(group()).toBe("");
    });
  },
  300_000,
);

test.concurrent(
  "NocoDB is gone after the last change: the summary still names every project, and nothing is said to be left to finish",
  async () => {
    await withSyncCli(async ({ run, nocodb, testHome, ...cli }) => {
      let writes = 0;
      const records = await cli.rows();
      nocodb.gate = async () => {};
      const whole = await run(["sync", "--dry-run"]);
      const wanted = whole.stdout.split("\n")[0]!.split("Projects: ")[1]!;
      const runs = join(testHome, "runs.jsonl");
      nocodb.gate = async (stage, { method }) => {
        if (method !== "GET") writes++;
        const isFinished =
          (await Bun.file(runs).exists()) &&
          (await readFile(runs, "utf8")).includes('"event":"finished"');
        if (stage === "before" && isFinished)
          return new Response("{}", { status: 400 });
      };
      const { exitCode, stdout, stderr } = await run(["sync"]);
      expect(records.length).toBeGreaterThan(0);
      expect(writes).toBeGreaterThan(0);
      expect(exitCode).toBe(0);
      expect(stdout).toStartWith(`Sync finished. Projects: ${wanted}\n`);
      expect(stdout).toContain("Linked to a record:\n  ");
      expect(stdout).toContain("Added to NocoDB:\n  ");
      expect(stdout).toContain("Waiting for you: 3\n");
      expect(stdout).toEndWith("Run `prjsync review` to go through them.\n");
      expect(stderr).toMatch(
        /^Warning: The sync is finished, but [^\n]+HTTP 400[^\n]+\n$/,
      );
      expect(stderr).not.toMatch(/finishes the rest|nothing was changed|http:/);
    });
    await withSyncCli(async ({ run, nocodb, testHome }) => {
      const runs = join(testHome, "runs.jsonl");
      nocodb.gate = async (stage) => {
        const isFinished =
          (await Bun.file(runs).exists()) &&
          (await readFile(runs, "utf8")).includes('"event":"finished"');
        if (stage === "before" && isFinished)
          return new Response("{}", { status: 400 });
      };
      const agent = await run(["sync", "--agent"]);
      expect(agent.exitCode).toBe(1);
      expect(agent.stderr).toContain("The sync is finished, but its reply");
      expect(agent.stderr).toMatch(/ \d+ changes were made before that\.\n$/);
    });
  },
  300_000,
);

test.concurrent(
  "a failed write is in the log once, with the request, the status and whether it was written, and never with the server's own text",
  async () => {
    await withEveryIssueCli(async (cli) => {
      const { token } = cli.nocodb;
      cli.nocodb.gate = async (stage, request) => {
        const refused = await refuseOneRecord(stage, request);
        if (!refused) return;
        const text = `the kettle said ${token}`;
        return Response.json({ msg: text, error: text }, { status: 400 });
      };
      const failures = async () =>
        (await readLog(cli.testHome)).filter(({ level }) => level === "error");
      await cli.run(["sync"]);
      const wanted = {
        method: "PATCH",
        status: 400,
        written: "no",
        fields: ["Goal"],
        change: expect.any(String),
      };
      expect(await failures()).toEqual([
        expect.objectContaining({ ...wanted, command: "sync" }),
      ]);
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      await pty.pick(NAMES.failing);
      await pty.pick("Try again");
      await pty.seeDrawn("The request is in prjsync.log.");
      pty.write("q");
      expect(await child.exited).toBe(0);
      pty.close();
      expect((await failures()).slice(1)).toEqual([
        expect.objectContaining({ ...wanted, command: "review" }),
      ]);
      const known = await cli.run(["report", "--json"]);
      const text = await readFile(
        join(cli.testHome, "issue-ids.jsonl"),
        "utf8",
      );
      const { id } = text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { id: string; key?: string })
        .findLast(({ key }) => key?.startsWith("write_failed:"))!;
      expect(known.exitCode).toBe(0);
      await cli.run(["resolve", id, "--retry"]);
      await cli.run(["resolve", id, "--retry"]);
      expect((await failures()).slice(2)).toEqual([
        expect.objectContaining({ ...wanted, command: "resolve" }),
      ]);
      const log = await readFile(join(cli.testHome, "prjsync.log"), "utf8");
      expect(log).not.toContain(token);
      expect(log).not.toContain("kettle");
    });
  },
  300_000,
);

test.concurrent(
  "a change that Things refuses is in the log without the words of Things",
  async () => {
    await withSyncCli(async ({ run, thingsFile, testHome }) => {
      const data = buildFakeThingsData();
      data.faults = { failsAfter: "CreateOrUpdateItems" };
      await writeFile(thingsFile, JSON.stringify(data));
      await run(["sync"]);
      expect(await readFile(join(testHome, "journal.jsonl"), "utf8")).toContain(
        "Internal error",
      );
      const failures = (await readLog(testHome)).filter(
        ({ level }) => level === "error",
      );
      expect(failures.length).toBeGreaterThan(0);
      for (const { message, written, title } of failures) {
        expect(message).toMatch(
          / in Things failed\. .+ The reason is in journal\.jsonl\.$/,
        );
        expect(written).toMatch(/^(yes|maybe)$/);
        expect(title).toBeString();
      }
      expect(JSON.stringify(failures)).not.toContain("Internal error");
    });
    await withSyncCli(
      async ({ run, thingsFile, testHome, nocodb }) => {
        const piece = nocodb.token.slice(3, 14);
        const title = `Lute ${piece}`;
        const data = buildFakeThingsData();
        fillThings(data, [project("PLute", title, { notes: "Two coats." })]);
        await fetch(
          `${nocodb.address}/api/v2/tables/${nocodb.tableId}/records`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "xc-token": nocodb.token,
            },
            body: JSON.stringify({
              "Project Name": title,
              Goal: "Two coats.",
              Status: "Backlog",
              "Things UUID": project("PLute", "").id,
            }),
            proxy: false,
          },
        );
        data.faults = { ignoredFields: ["tags"] };
        await writeFile(thingsFile, JSON.stringify(data));
        await run(["sync", "--uuid", project("PLute", "").id]);
        const log = await readLog(testHome);
        expect(log.map(({ level }) => level)).toEqual(["error"]);
        expect(log[0]).toMatchObject({
          title: expect.stringContaining("which is not shown"),
          message: expect.stringMatching(
            /^Setting the status tag of \(a title with a part of the NocoDB token, which is not shown\) in Things failed\./,
          ),
          written: "maybe",
        });
        expect(JSON.stringify(log)).not.toContain(piece);
      },
      { records: [], fields: SYNC_FIELDS },
    );
  },
  300_000,
);

test.concurrent(
  "One project only, and without the status sync",
  async () => {
    await withSyncCli(async ({ run, rows }) => {
      const args = ["sync", "--no-status-sync", "--uuid", EXACT];
      const { stdout } = await run(args);
      expect(stdout).toStartWith("Sync finished. Projects: 1 linked");
      expect(stdout).toContain("\nWaiting for you: 3\n");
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
  300_000,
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
      { overrides: { nocodbUrl } },
    );
    await withSyncCli(async ({ run, thingsFile, written }) => {
      await writeFile(thingsFile, "{ broken");
      const { exitCode, stdout, stderr } = await run(["sync"]);
      expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
      expect(stderr).toMatch(/^Error: Things could not be read, [^\n]+\n$/);
      expect(written()).toBe(0);
    });
  },
  300_000,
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
  300_000,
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
      { overrides: { decisionsFolder: undefined } },
    );
  },
  300_000,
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
  300_000,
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
      { overrides: { fieldMappings: {} } },
    );
  },
  300_000,
);

const QUESTION = "Do you want to go through them now?";

test.concurrent(
  "Nothing is open: no question is asked, also in a terminal",
  async () => {
    await withSyncCli(
      async (cli) => {
        const data = buildFakeThingsData();
        fillThings(data, [project("Pond", "Dig a pond")]);
        await writeFile(cli.thingsFile, JSON.stringify(data));
        const pty = new Pty(cli);
        const child = pty.start(["sync"]);
        expect(await child.exited).toBe(0);
        await pty.see("Nothing is waiting for you.\r\n");
        expect(pty.screen).not.toContain(QUESTION);
        pty.close();
      },
      { records: [], fields: SYNC_FIELDS },
    );
  },
  300_000,
);

test.concurrent(
  "A project has no match: the sync carries on without asking, and asks once when its work is done",
  async () => {
    await withEveryIssueCli(async (cli) => {
      const pty = new Pty(cli);
      const child = pty.start(["sync"]);
      await pty.see(QUESTION);
      const saved = await readFile(join(cli.testHome, "runs.jsonl"), "utf8");
      expect(saved.trim().split("\n").at(-1)).toContain('"event":"listed"');
      const written = cli.written();
      expect(written).toBeGreaterThan(0);
      await pty.pick("No, later");
      await pty.see("Run `prjsync review` to go through them.");
      expect(await child.exited).toBe(0);
      expect(cli.written()).toBe(written);
      expect(pty.screen.split(QUESTION)).toHaveLength(2);

      const dry = pty.start(["sync", "--dry-run"]);
      expect(await dry.exited).toBe(0);
      const agent = pty.start(["sync", "--agent"]);
      expect(await agent.exited).toBe(0);
      await pty.see("Open issues: ");
      expect(pty.screen.split(QUESTION)).toHaveLength(2);
      pty.close();
    });
  },
  300_000,
);

test.concurrent(
  "A project is still open although its record is closed: the summary names it and says why, raises no issue, and with twenty of them the question is still on the screen",
  async () => {
    const titles = Array.from(
      { length: 20 },
      (_, index) =>
        `Repaint the garden bench number ${index + 1} before the summer guests arrive`,
    );
    const open = titles.map((title, index) => project(`Bench${index}`, title));
    const records = titles.map((title, index) => ({
      "Project Name": title,
      Status: "Canceled",
      "Things UUID": open[index]!.id,
    }));
    const [twin, similar] = ["Tune the zither", "Tune a zither"];
    const extra = { "Project Name": similar, Status: "Backlog" };
    await withSyncCli(
      async (cli) => {
        const data = buildFakeThingsData();
        fillThings(data, [...open, project("Zither", twin)]);
        await writeFile(cli.thingsFile, JSON.stringify(data));
        const pty = new Pty(cli);
        const child = pty.start(["sync"]);
        await pty.see(QUESTION);
        await pty.pick("No, later");
        expect(await child.exited).toBe(0);
        const lines = pty.screen
          .split("\n")
          .map((line) => line.split("\r").at(-1)!);
        const named = lines.filter((line) => line.includes("still open in"));
        expect(named).toHaveLength(20);
        expect(named[0]).toMatch(/^ {2}Repaint .*…: still open in Things, /);
        expect(lines).toContain("Needs a look: 20");
        expect(lines).toContain("Waiting for you: 1");
        for (const line of named)
          expect(Bun.stringWidth(line)).toBeLessThanOrEqual(80);
        const end = lines.findIndex((line) => line.startsWith("> "));
        const visible = lines.slice(end - 23, end + 1);
        expect(visible).toContain(QUESTION);
        expect(visible).toContain("Waiting for you: 1");
        pty.close();
      },
      { records: [...records, extra], fields: SYNC_FIELDS },
    );
  },
  300_000,
);

test.concurrent(
  "An ordinary sync: the summary has no detail but the names of projects linked or created and of those that need attention, and its counts are the agent's",
  async () => {
    await withSyncCli(async (cli) => {
      const { stdout } = await cli.run(["sync"]);
      const named = stdout.split("\n").filter((line) => line.startsWith("  "));
      expect(stdout).toContain(
        "\nLinked to a record:\n  Build a cedar birdhouse\n",
      );
      expect(named).toHaveLength(1 + 5 + 1);
      const [, ofPerson] = /Projects: (.*)/.exec(stdout)!;
      await withSyncCli(async (other) => {
        const agent = await other.run(["sync", "--agent"]);
        expect(agent.stdout).toContain(ofPerson!);
        const [, open] = /Waiting for you: (\d+)/.exec(stdout)!;
        expect(agent.stdout).toContain(`Open issues: ${open}`);
      });
    });
  },
  300_000,
);

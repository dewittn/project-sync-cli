import { expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { withEveryIssueCli } from "../../dev/cli/every-issue-cli.ts";
import { Pty } from "../../dev/cli/pty.ts";
import { type SyncCli, withSyncCli } from "../../dev/cli/sync-cli.ts";
import { commandWith, fillIn } from "../../dev/sync/agent-session.ts";
import { TRIAL_DECISIONS_FILE } from "../home/decisions-folder.ts";
import { TRIAL_TABLE } from "../trial.ts";

const LIMIT = 300_000;
const NOTICE = `The trial is on: prjsync writes only to a table named "${TRIAL_TABLE}", and changes nothing in Things. The table in the settings is `;
const LEFT_OUT = "Would have changed in Things, but the trial is on";
const RECORDS = [
  { "Project Name": "Visit seven bridges", Status: "Backlog" },
  { "Project Name": "Mend the kite", Status: "Backlog" },
];

const readThings = ({ thingsFile }: SyncCli) =>
  readFile(thingsFile, "utf8").catch(() => null);

async function readConfig({ testHome }: SyncCli): Promise<object> {
  return JSON.parse(
    await readFile(join(testHome, "config.json"), "utf8"),
  ) as object;
}

test(
  "The settings point at another table: the command stops before it writes anything and names the table it found",
  async () => {
    await withSyncCli(
      async (cli) => {
        const things = await readThings(cli);
        const attempts = [
          ["sync"],
          ["sync", "--dry-run"],
          ["sync", "--agent"],
          ["resolve", "t1", "--ignore"],
          ["resolve", "t1", "--ignore", "--agent"],
        ];
        for (const args of attempts) {
          const { exitCode, stdout, stderr } = await cli.run(args);
          expect({ args, exitCode }).toEqual({ args, exitCode: 1 });
          expect(stdout + stderr).toContain(
            `the table ${cli.nocodb.tableId} in the settings is named "Almost ${TRIAL_TABLE}", so nothing was changed.`,
          );
        }
        expect(cli.written()).toBe(0);
        expect(await readThings(cli)).toBe(things);
        const status = await cli.run(["status", "--detailed"]);
        expect(status.stdout).toContain(
          "A sync stops before it changes anything.",
        );
      },
      { isTrial: true, tableName: `Almost ${TRIAL_TABLE}`, records: RECORDS },
    );
  },
  LIMIT,
);

test("a name that differs only in its letters or spaces is another name", async () => {
  for (const tableName of ["projects testing", "Projects  Testing"])
    await withSyncCli(
      async (cli) => {
        const { exitCode, stderr } = await cli.run(["sync"]);
        expect(exitCode).toBe(1);
        expect(stderr).toContain(`is named "${tableName}"`);
        expect(cli.written()).toBe(0);
      },
      { isTrial: true, tableName, records: RECORDS },
    );
});

test("the table gets another name after a command has read it: nothing is written", async () => {
  await withSyncCli(
    async (cli) => {
      let isRenamed = false;
      cli.nocodb.gate = async (stage, { path }) => {
        if (stage === "before" || isRenamed || !path.includes("/records"))
          return;
        isRenamed = true;
        await cli.nocodb.rename("Renamed projects");
      };
      const { stdout } = await cli.run(["sync"]);
      expect(isRenamed).toBeTrue();
      expect(stdout).toContain(" failed");
      expect(cli.written()).toBe(0);
    },
    { isTrial: true, records: RECORDS },
  );
});

test("the name in the settings says nothing: only the name from the server counts", async () => {
  await withSyncCli(
    async (cli) => {
      const { exitCode } = await cli.run(["sync"]);
      expect(exitCode).toBe(1);
      expect(cli.written()).toBe(0);
    },
    {
      isTrial: true,
      tableName: `${TRIAL_TABLE} 2`,
      records: RECORDS,
      overrides: { projectName: TRIAL_TABLE, tableName: TRIAL_TABLE },
    },
  );
});

test(
  "status, sync, resolve and report say that the trial is on and which table is used",
  async () => {
    await withEveryIssueCli(
      async (cli) => {
        const things = JSON.parse((await readThings(cli))!) as object;
        const notice = NOTICE + cli.nocodb.tableId;
        const plain = await cli.run(["sync"]);
        expect(plain).toMatchObject({ exitCode: 0, stderr: "" });
        expect(plain.stdout).toStartWith(notice);
        expect(plain.stdout).toContain(`${LEFT_OUT}: `);
        expect(plain.stdout).toContain("a new project");
        expect(plain.stdout).not.toContain("Added to Things");

        const agent = await cli.run(["sync", "--agent"]);
        expect(agent.stdout).toStartWith(notice);
        expect(agent.stdout).toContain(`- ${LEFT_OUT}: "`);
        const json = await cli.run(["sync", "--agent", "--json"]);
        const reply = JSON.parse(json.stdout) as Record<string, unknown>;
        expect(reply.trial).toStartWith(notice);
        const command = commandWith(agent.stdout, "--defer");
        const answered = await cli.run([
          "resolve",
          ...fillIn(command, "Which one is it?"),
        ]);
        expect(answered.stdout).toStartWith(notice);
        const report = await cli.run(["report"]);
        expect(report.stdout).toStartWith(notice);
        expect(report.stdout).toContain(`## ${LEFT_OUT}`);
        const status = await cli.run(["status"]);
        expect(status.stdout).toStartWith(notice);
        expect(status.stdout).toContain("Trial:           on, ");
        const dry = await cli.run(["sync", "--dry-run"]);
        expect(dry.stdout).toStartWith(notice);
        expect(dry.stdout).toContain(`${LEFT_OUT}: `);
        expect(JSON.parse((await readThings(cli))!)).toEqual(things);
      },
      { isTrial: true },
    );
  },
  LIMIT,
);

test(
  "the review says that the trial is on, and which table is used",
  async () => {
    await withEveryIssueCli(
      async (cli) => {
        await cli.run(["sync"]);
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        await pty.see("The trial is on");
        await pty.see(cli.nocodb.tableId);
        await pty.seeDrawn("Trial: nothing in Things is changed");
        child.kill("SIGTERM");
        await child.exited;
      },
      { isTrial: true },
    );
  },
  LIMIT,
);

test("the records and decisions of a trial are apart from the real ones", async () => {
  await withSyncCli(
    async (cli) => {
      await cli.run(["sync"]);
      expect((await readdir(cli.testHome)).toSorted()).toEqual([
        "config.json",
        "decisions",
        "sync.lock",
        "trial",
      ]);
      expect(await readdir(join(cli.testHome, "trial"))).toContain(
        "journal.jsonl",
      );
      const folder = dirname(cli.decisions);
      expect(await readdir(folder)).toEqual([TRIAL_DECISIONS_FILE]);
      expect(await readFile(cli.decisions, "utf8")).toContain(
        "belongs to the trial",
      );

      const off = await cli.run(["config", "--trial", "off"], {
        input: "yes\n",
      });
      expect(off.exitCode).toBe(0);
      expect((await readdir(folder)).toSorted()).toEqual([
        "prjsync-decisions.md",
        TRIAL_DECISIONS_FILE,
      ]);
      const report = await cli.run(["report"]);
      expect(report.stdout).toContain("No sync has run yet.");
      const written = cli.written();
      const real = await cli.run(["sync"]);
      expect(real.exitCode).toBe(1);
      expect(real.stderr).toContain(
        `The trial is off, but the table ${cli.nocodb.tableId} in the settings is the test table`,
      );
      expect(cli.written()).toBe(written);
      await cli.nocodb.rename("Real projects");
      const things = await readThings(cli);
      const moved = await cli.run(["sync"]);
      expect(moved).toMatchObject({ exitCode: 0 });
      expect(moved.stdout).not.toContain("trial");
      expect(moved.stdout).toContain("Added to Things:");
      expect(await readThings(cli)).not.toBe(things);
    },
    { isTrial: true, records: RECORDS },
  );
}, 300_000);

test("--trial off says what it means and asks once; only yes turns it off", async () => {
  await withSyncCli(
    async (cli) => {
      for (const input of ["no\n", "\n", "y\n"]) {
        const { stdout, stderr } = await cli.run(["config", "--trial", "off"], {
          input,
        });
        expect(stdout).toBe("Nothing was changed.\n");
        expect(stderr).toContain(
          `prjsync writes to the table ${cli.nocodb.tableId} in NocoDB and changes projects in Things`,
        );
        expect(await readConfig(cli)).toMatchObject({ trial: true });
      }
      const ended = await cli.run(["config", "--trial", "off"]);
      expect(ended.exitCode).toBe(1);
      expect(await readConfig(cli)).toMatchObject({ trial: true });
      const agreed = await cli.run(["config", "--trial", "off"], {
        input: "yes\n",
      });
      expect(agreed.stdout).toEndWith("\nThe trial is off.\n");
      expect(await readConfig(cli)).toMatchObject({ trial: false });
      const again = await cli.run(["config", "--trial", "off"]);
      expect(again).toMatchObject({ exitCode: 0, stderr: "" });
      const on = await cli.run(["config", "--trial", "on"]);
      expect(on).toMatchObject({ exitCode: 0, stderr: "" });
      expect(on.stdout).toContain(NOTICE + cli.nocodb.tableId);
      expect(await readConfig(cli)).toMatchObject({ trial: true });
    },
    { isTrial: true },
  );
});

test("the trial can't be turned off by an agent, a flag of another command, or a variable", async () => {
  await withSyncCli(
    async (cli) => {
      const input = "yes\n";
      const off = ["config", "--trial", "off"];
      const attempts = [
        cli.run([...off, "--agent"], { input }),
        cli.run(off, { input, env: { PRJSYNC_AGENT: "1" } }),
        cli.run(["sync", "--trial", "off"], { input }),
        cli.run(["status", "--trial=off"], { input }),
        cli.run(["config", "--trial", "maybe"], { input }),
        cli.run(["config", "--trial="], { input }),
      ];
      for (const { exitCode } of await Promise.all(attempts))
        expect(exitCode).toBe(1);
      expect(await readConfig(cli)).toMatchObject({ trial: true });
      const { stdout } = await cli.run(["status"], {
        env: { PRJSYNC_TRIAL: "off", TRIAL: "false" },
      });
      expect(stdout).toStartWith("The trial is on");
      expect(cli.written()).toBe(0);
    },
    { isTrial: true },
  );
});

test("a trial setting that is not true or false makes the config unusable", async () => {
  await withSyncCli(
    async (cli) => {
      const file = join(cli.testHome, "config.json");
      const saved = await readConfig(cli);
      for (const trial of ["false", 0, null]) {
        await writeFile(file, JSON.stringify({ ...saved, trial }));
        const { exitCode, stderr } = await cli.run(["sync"]);
        expect(exitCode).toBe(1);
        expect(stderr).toContain('"trial" is not true or false');
      }
      expect(cli.written()).toBe(0);
    },
    { isTrial: true },
  );
});

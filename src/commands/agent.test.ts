import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type SyncCli, withSyncCli } from "../../dev/cli/sync-cli.ts";
import type { Run } from "../../dev/cli/test-cli.ts";
import { unusedAddress } from "../../dev/nocodb/test-nocodb.ts";
import { commandsIn } from "../../dev/sync/agent-session.ts";
import {
  addNowhere,
  NAMES,
  PROJECTS,
  RECORDS,
} from "../../dev/sync/every-issue.ts";
import { fillThings, SYNC_FIELDS } from "../../dev/sync/test-sync.ts";
import { buildFakeThingsData } from "../../dev/things/fake-data.ts";
import type { Reply } from "../agent/render-reply.ts";

const FAILING_RECORD = 9;
const UNCLEAR = { "Project Name": NAMES.unclear, Status: "Backlog" };
const CHOICES: Record<string, [option: string, words: string]> = {
  ambiguous_match: ["--link", "The titles are the same; it's this one."],
  unmatched_project: ["--create", "Another boat, 'the small one'"],
  uuid_conflict: ["--link", "Its old project is gone & this is it"],
  project_completed: ["--set-status", "Things says so"],
  invalid_value: ["--defer", "Which area should this have?"],
  notes_merged: ["--text", "White paper, 12 pieces.\n\nFrom the Ceiling."],
  write_failed: ["--retry", "Why is this record refused?"],
  unclear_creation: ["--defer", "Is it the one that crosses rivers?"],
};

type Home = typeof import("../home/decisions-folder.ts");
type Shell = (command: string, env?: Record<string, string>) => Promise<Run>;

async function withAgentCli(
  work: (cli: SyncCli, shell: Shell) => Promise<void>,
): Promise<void> {
  await withSyncCli(
    async (cli) => {
      const bin = join(cli.dir, "bin");
      await mkdir(bin);
      const program = join(bin, "prjsync");
      await writeFile(
        program,
        `#!/bin/sh\nexec ${cli.source.map((one) => `'${one}'`).join(" ")} "$@"\n`,
      );
      await chmod(program, 0o755);
      const data = buildFakeThingsData();
      fillThings(data, PROJECTS);
      addNowhere(data);
      await writeFile(cli.thingsFile, JSON.stringify(data));
      cli.nocodb.gate = refuseOneRecord;
      await work(cli, (command, env = {}) =>
        cli.run(["-c", command], {
          program: ["/bin/zsh", "-f"],
          env: { PATH: `${bin}:${process.env.PATH}`, ...env },
        }),
      );
    },
    { records: [...RECORDS, UNCLEAR], fields: SYNC_FIELDS },
  );
}

const refuseOneRecord: SyncCli["nocodb"]["gate"] = async (
  stage,
  { method, body },
) => {
  const isIt = JSON.stringify(body ?? "").includes(`"Id":${FAILING_RECORD}`);
  if (stage === "before" && method === "PATCH" && isIt)
    return Response.json({ msg: "refused" }, { status: 400 });
};

async function leaveUnclearCreation({
  run,
  thingsFile,
}: SyncCli): Promise<void> {
  const read = async () =>
    JSON.parse(await readFile(thingsFile, "utf8")) as ReturnType<
      typeof buildFakeThingsData
    >;
  const data = await read();
  data.faults = { failsAfter: "CreateOrUpdateItems" };
  await writeFile(thingsFile, JSON.stringify(data));
  await run(["sync"]);
  const after = await read();
  delete after.faults;
  const made = after.items.find(
    ({ attributes }) => attributes.title === NAMES.unclear,
  );
  if (!made) throw new Error("No project was made.");
  made.attributes.title = "Cross seven rivers";
  await writeFile(thingsFile, JSON.stringify(after));
}

function choose(reply: string): { kind: string; command: string } {
  const [, kind = ""] = reply.match(/## Issue i\d+ \(\d+ of \d+\): (\w+)/)!;
  const commands = commandsIn(reply);
  const [option, words] = CHOICES[kind]!;
  const command =
    commands.find((one) => one.includes(` ${option}`)) ?? commands.at(-1)!;
  return { kind, command: command.replace(/<[^>]+>/, words) };
}

for (const mode of ["flag", "variable"])
  test.concurrent(
    `A copied command works, for every kind of issue, through a real shell, with the ${mode}`,
    async () => {
      await withAgentCli(async (cli, shell) => {
        await leaveUnclearCreation(cli);
        const env: Record<string, string> =
          mode === "variable" ? { PRJSYNC_AGENT: "1" } : {};
        const start = `prjsync sync${mode === "flag" ? " --agent" : ""}`;
        const kinds = new Set<string>();
        let answer = await shell(start, env);
        for (let turn = 0; commandsIn(answer.stdout).length; turn++) {
          expect(answer).toMatchObject({ exitCode: 0, stderr: "" });
          if (turn > 25) throw new Error("The session doesn't end.");
          const { kind, command } = choose(answer.stdout);
          kinds.add(kind);
          answer = await shell(command, env);
          expect(answer.stdout).toMatch(/^(Done|Failed): /);
        }
        expect([...kinds].toSorted()).toEqual(Object.keys(CHOICES).toSorted());
        expect(answer.stdout).toContain("No open issue is left.");
        expect(answer.stdout).toContain("\n# prjsync report\n");
        const again = await shell(start, env);
        expect(again.stdout).toStartWith("The sync is clean.");
        const saved = await readFile(
          join(cli.testHome, "journal.jsonl"),
          "utf8",
        );
        expect(saved).not.toContain('"by":"person"');
        expect(saved).not.toContain(cli.nocodb.token);
      });
    },
    60_000,
  );

test.concurrent(
  "The agent tries to change the config: every command that isn't on the list is refused and nothing changes",
  async () => {
    await withAgentCli(async ({ run, testHome, written }) => {
      const file = join(testHome, "config.json");
      const before = await readFile(file, "utf8");
      const refused = [
        ["config", "--nocodb-url", "http://127.0.0.1:1", "--agent"],
        ["map", "--auto", "--agent"],
        ["test", "--agent"],
        ["delete", "--agent"],
        ["--agent"],
        ["sync", "--agent", "--table-id", "other"],
        ["resolve", "i1", "--agent", "--nocodb-url", "http://127.0.0.1:1"],
        ["sync", "--agent", "--home", testHome],
        ["report", "--agent", `--home=${testHome}`],
      ];
      for (const args of refused) {
        const { exitCode, stdout, stderr } = await run(args);
        expect({ args, exitCode, stdout }).toEqual({
          args,
          exitCode: 1,
          stdout: "",
        });
        expect(stderr).toMatch(/^Error: Agent mode [^\n]+\n$/);
      }
      expect(await readFile(file, "utf8")).toBe(before);
      expect(written()).toBe(0);
    });
  },
);

test.concurrent(
  "The environment variable is set and no flag: the command runs in agent mode, and 0 leaves it off",
  async () => {
    await withAgentCli(async ({ run }) => {
      const as = (value: string) =>
        run(["config"], { env: { PRJSYNC_AGENT: value } });
      expect((await as("1")).stderr).toContain("Agent mode allows only");
      for (const value of ["", "0", "false"])
        expect((await as(value)).stderr).not.toContain("Agent mode");
      const status = await run(["status"], { env: { PRJSYNC_AGENT: "1" } });
      expect(status).toMatchObject({ exitCode: 0, stderr: "" });
    });
  },
);

test.concurrent(
  "A script asks for JSON: every reply in agent mode is JSON",
  async () => {
    await withAgentCli(async ({ run }) => {
      const json = async (args: string[]) => {
        const { stdout, exitCode } = await run([...args, "--agent", "--json"]);
        expect(exitCode).toBe(0);
        return JSON.parse(stdout) as Reply;
      };
      expect((await json(["sync", "--dry-run"])).message).toContain("dry run");
      const { issue, rules } = await json(["sync"]);
      expect(rules).toContain("## Rules");
      const next = await json(["resolve", issue!.id, "--defer", "Which?"]);
      expect(next).toMatchObject({
        message: expect.stringMatching(/^Done: /),
        reminder: expect.any(String),
        issue: { commands: expect.any(Array) },
      });
      expect((await json(["resolve", "i99"])).message).toStartWith("Nothing");
      expect((await json(["report"])).report!.title).toBe("prjsync report");
      expect((await json(["status"])).message).toContain("Last sync:");
      const refused = await run(["config", "--agent", "--json"]);
      expect(JSON.parse(refused.stderr)).toEqual({ error: expect.any(String) });
    });
  },
);

test.concurrent(
  "The sync could not run: the reply is one line naming the cause and the exit code is non-zero",
  async () => {
    await withSyncCli(
      async ({ run, decisions }) => {
        const before = await readFile(decisions, "utf8");
        for (const args of [["sync"], ["resolve", "i1", "--ignore"]]) {
          const { exitCode, stdout, stderr } = await run([...args, "--agent"]);
          expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
          expect(stderr).toMatch(/^Error: NocoDB could not be read[^\n]+\n$/);
        }
        expect(await readFile(decisions, "utf8")).toBe(before);
      },
      { overrides: { nocodbUrl: await unusedAddress() } },
    );
  },
);

test.concurrent(
  "Without agent mode, resolve and report work too, and the journal says that a person chose",
  async () => {
    await withAgentCli(async ({ run, testHome }) => {
      expect((await run(["report"])).stdout).toContain("No sync has run yet.");
      await run(["sync"]);
      const shown = await run(["resolve", "i1"]);
      expect(shown.stdout).toContain("Nothing was changed.");
      expect(shown.stdout).not.toContain("--agent");
      expect(shown.stdout).not.toContain("Reminder:");
      const { command } = choose(shown.stdout);
      expect(command).toStartWith("prjsync resolve i1 --link 2 ");
      const done = await run([
        "resolve",
        "i1",
        "--link",
        "2",
        "--reason",
        "I know",
      ]);
      expect(done.stdout).toStartWith("Done: ");
      const saved = await readFile(join(testHome, "journal.jsonl"), "utf8");
      expect(saved).toContain('"by":"person"');
      expect((await run(["report"])).stdout).toContain("Chosen by the person");
    });
  },
);

test.concurrent(
  "The decisions file keeps its line endings, its mode and its link, and nothing else is left beside it",
  async () => {
    await withAgentCli(async ({ run, decisions, testHome }) => {
      const text = (await readFile(decisions, "utf8"))
        .replaceAll("\n", "\r\n")
        .trimEnd();
      const real = join(testHome, "decisions", "kept-elsewhere.md");
      await writeFile(decisions, text);
      await chmod(decisions, 0o640);
      await rename(decisions, real);
      await symlink(real, decisions);
      await writeFile(`${real}.prjsync-unfinished`, "left by a kill");

      const { stdout } = await run(["sync", "--agent"]);
      const id = stdout.match(/## Issue (i\d+)/)![1]!;
      await run(["resolve", id, "--agent", "--defer", "Which one?"]);
      const edited = await readFile(real, "utf8");
      expect(edited).toMatch(/\r\n- ambiguous_match:\S+ \| Which one\?\r\n/);
      expect(
        edited.replace(/- ambiguous_match:\S+ \| Which one\?\r\n/, ""),
      ).toBe(text);
      expect((await stat(real)).mode & 0o777).toBe(0o640);
      expect((await readdir(dirname(real))).toSorted()).toEqual([
        "kept-elsewhere.md",
        "prjsync-decisions.md",
      ]);
    });
  },
);

test.concurrent(
  "A decisions file that can't be read or changed stops resolve before anything is changed",
  async () => {
    await withAgentCli(async ({ run, decisions, written }) => {
      const { stdout } = await run(["sync", "--agent"]);
      const id = stdout.match(/## Issue (i\d+)/)![1]!;
      const before = written();
      const good = await readFile(decisions);
      const link = [
        "resolve",
        id,
        "--agent",
        "--link",
        "2",
        "--reason",
        "Same",
      ];
      const broken: [string, () => Promise<unknown>][] = [
        ["a mistake", () => writeFile(decisions, "## Something else\n")],
        [
          "not UTF-8",
          () =>
            writeFile(
              decisions,
              Buffer.concat([good, Buffer.from([0x3e, 0x20, 0xe9, 0x0a])]),
            ),
        ],
        ["empty", () => writeFile(decisions, "")],
        ["read-only", () => chmod(decisions, 0o400)],
      ];
      for (const [name, spoil] of broken) {
        await spoil();
        const kept = await readFile(decisions);
        const { exitCode, stderr } = await run(link);
        expect({ name, exitCode }).toEqual({ name, exitCode: 1 });
        expect(stderr).toMatch(/^Error: [^\n]*prjsync-decisions\.md[^\n]*\n$/);
        expect(await readFile(decisions)).toEqual(kept);
        await writeFile(decisions, good, { mode: 0o600 }).catch(() => {});
      }
      expect(written()).toBe(before);
    });
  },
);

test.concurrent(
  "The next issue can't be read after a choice: one line says that the choice was carried out",
  async () => {
    await withAgentCli(async ({ run, decisions, nocodb }) => {
      const { stdout } = await run(["sync", "--agent"]);
      const id = stdout.match(/## Issue (i\d+)/)![1]!;
      nocodb.gate = async (stage) => {
        const text = await readFile(decisions, "utf8");
        if (stage === "before" && text.includes("| Which one?"))
          return new Response("{}", { status: 500 });
      };
      const args = ["resolve", id, "--agent", "--defer", "Which one?"];
      const stopped = await run(args);
      expect(stopped).toMatchObject({ exitCode: 1, stdout: "" });
      expect(stopped.stderr).toMatch(
        /^Error: NocoDB could not be read\. [^\n]+ Done: leave [^\n]+\n$/,
      );
      expect(stopped.stderr).not.toMatch(/nothing was changed/i);
      nocodb.gate = refuseOneRecord;
      const again = await run(args);
      expect(again.exitCode).toBe(0);
      expect(again.stdout).toContain("is closed. The earlier choice: leave");
      const report = await run(["report", "--agent"]);
      expect(report.stdout).toContain("## Commands that stopped");
    });
  },
);

test.concurrent(
  "NocoDB goes away in the middle of a link: the line says what is known, and the next command finishes it",
  async () => {
    await withAgentCli(async ({ run, nocodb, rows, testHome }) => {
      const { stdout } = await run(["sync", "--agent"]);
      const id = stdout.match(/## Issue (i\d+)/)![1]!;
      const before = await rows();
      let isAway = false;
      nocodb.gate = async (_stage, { method }) => {
        isAway ||= method === "PATCH";
        return isAway ? new Response("{}", { status: 503 }) : undefined;
      };
      const link = [id, "--agent", "--link", "2", "--reason", "Same"];
      const stopped = await run(["resolve", ...link]);
      expect(stopped).toMatchObject({ exitCode: 1, stdout: "" });
      expect(stopped.stderr).toMatch(
        /^Error: [^\n]+ is saved and not finished\. Changes that may have been made: 1\. [^\n]+\n$/,
      );
      expect(stopped.stderr).not.toMatch(/carried out|nothing was/i);
      const while503 = await run(["sync", "--agent"]);
      expect(while503.stderr).toContain("is saved and not finished.");
      nocodb.gate = refuseOneRecord;
      expect(await rows()).toEqual(before);
      const { stdout: report } = await run(["report", "--agent"]);
      expect(report).toContain("was begun and is not finished");
      const again = await run(["resolve", ...link]);
      expect(again.stdout).toStartWith("Done: link ");
      const saved = await readFile(join(testHome, "journal.jsonl"), "utf8");
      expect(saved.match(/"event":"chosen"/g)).toHaveLength(1);
    });
  },
);

test.concurrent(
  "NocoDB goes away after an earlier choice was finished: the line says both and doesn't claim that nothing changed",
  async () => {
    await withAgentCli(async ({ run, decisions, nocodb }) => {
      const { stdout } = await run(["sync", "--agent"]);
      const id = stdout.match(/## Issue (i\d+)/)![1]!;
      const link = [id, "--agent", "--link", "2", "--reason", "Same"];
      nocodb.gate = async (stage, { method }) => {
        if (stage === "after" && method === "PATCH")
          await chmod(dirname(decisions), 0o500);
        return undefined;
      };
      await run(["resolve", ...link]);
      await chmod(dirname(decisions), 0o700);
      nocodb.gate = async () =>
        (await readFile(decisions, "utf8")).includes("- 3 |")
          ? new Response("{}", { status: 503 })
          : undefined;
      const stopped = await run(["resolve", "i99", "--agent", "--ignore"]);
      expect(stopped.exitCode).toBe(1);
      expect(stopped.stderr).toMatch(/^Error: NocoDB could not be read\. /);
      expect(stopped.stderr).toContain(
        "Finished from an earlier command: link",
      );
      expect(stopped.stderr).not.toMatch(/nothing was changed/i);
    });
  },
);

test.concurrent(
  "The owner edits the decisions file while prjsync writes it: the edit stays, and prjsync writes nothing",
  async () => {
    await withAgentCli(async ({ checkout, decisions }) => {
      const copy = join(checkout, "src/home/decisions-folder.ts");
      const { DecisionsFolder } = (await import(copy)) as Home;
      const { file, folder } = await DecisionsFolder.open(dirname(decisions));
      const text = await readFile(file, "utf8");
      const own = `${text}> added by hand\n`;
      const opened = await DecisionsFolder.open(folder);
      const edit = opened.edit((old) => {
        writeFileSync(file, own);
        return `${old}- 5\n`;
      });
      await expect(edit).rejects.toThrow("was edited at the same moment");
      expect(await readFile(file, "utf8")).toBe(own);
      expect(await readdir(folder)).toHaveLength(1);
    });
  },
);

test.concurrent(
  "A choice that is saved and then stopped is finished by the next command, with its reason",
  async () => {
    await withAgentCli(async ({ run, decisions, nocodb, testHome }) => {
      const { stdout } = await run(["sync", "--agent"]);
      const id = stdout.match(/## Issue (i\d+)/)![1]!;
      const journal = join(testHome, "journal.jsonl");
      nocodb.gate = async (stage, { method }) => {
        const isWrite = stage === "after" && method === "PATCH";
        if (isWrite && (await readFile(journal, "utf8")).includes("chosen"))
          await chmod(dirname(decisions), 0o500);
        return undefined;
      };
      const reason = "It is this one";
      const link = [id, "--agent", "--link", "2", "--reason", reason];
      const stopped = await run(["resolve", ...link]);
      await chmod(dirname(decisions), 0o700);
      expect(stopped).toMatchObject({ exitCode: 1, stdout: "" });
      expect(stopped.stderr).toContain(
        "is saved and not finished. Changes made for it so far: 3. The next `resolve` or `sync` finishes it.",
      );
      nocodb.gate = refuseOneRecord;
      const again = await run(["resolve", ...link]);
      expect(again.stdout).toStartWith("Done: link ");
      expect(await readFile(decisions, "utf8")).toMatch(/^- 3 \| /m);
      const { stdout: report } = await run(["report", "--agent"]);
      expect(report).toContain(`Reason: "${reason}"`);
    });
  },
);

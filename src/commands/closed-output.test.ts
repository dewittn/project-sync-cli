import { expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withEveryIssueCli } from "../../dev/cli/every-issue-cli.ts";
import { type SyncCli, withSyncCli } from "../../dev/cli/sync-cli.ts";
import { writeFakeThingsData } from "../../dev/things/fake-data.ts";
import { commandWith, fillIn } from "../../dev/sync/agent-session.ts";
import { readLog } from "../../dev/cli/test-cli.ts";

const NOT_SHOWN = "The output was closed before this could be shown";
const NOBODY_READS = 'exec 3>"$0"; { "$@" 2>&3; echo "exit $?" >&3; } | true';
const NOBODY_READS_ERRORS =
  'exec 3>"$0"; { "$@" 2>&1; echo "exit $?" >&3; } | true';

async function runUnread(
  { source, dir, run }: SyncCli,
  args: string[],
  script = NOBODY_READS,
): Promise<string> {
  const kept = join(dir, "stderr");
  await run([kept, ...source, ...args], {
    program: ["/bin/bash", "-c", script],
  });
  return readFile(kept, "utf8");
}

async function notShown({ testHome }: SyncCli): Promise<string[]> {
  const entries = await readLog(testHome);
  return entries
    .map(({ message }) => String(message))
    .filter((message) => message.startsWith(NOT_SHOWN));
}

test("nobody reads the output of a sync: it ends quietly, and the log has the summary", async () => {
  await withSyncCli(async (cli) => {
    expect(await runUnread(cli, ["sync"])).toBe("exit 0\n");
    expect(cli.written()).toBeGreaterThan(0);
    const [summary, ...others] = await notShown(cli);
    expect(summary).toContain("Sync finished. Projects: ");
    expect(summary).toContain("Added to NocoDB:");
    expect(others).toEqual([]);
  });
});

test("nobody reads the errors and the progress either: the sync is complete all the same", async () => {
  await withSyncCli(async (cli) => {
    const args = ["sync", "--verbose"];
    expect(await runUnread(cli, args, NOBODY_READS_ERRORS)).toBe("exit 0\n");
    expect((await notShown(cli))[0]).toContain("Sync finished. Projects: ");
    const again = await cli.run(["sync", "--dry-run"]);
    expect(again.stdout).not.toContain("updated");
  });
});

test("a summary that nobody read and that holds a part of the token is not in the log", async () => {
  await withSyncCli(async (cli) => {
    const piece = cli.nocodb.token.slice(4, 14);
    await writeFakeThingsData(cli.thingsFile);
    const [first] = await cli.projects();
    const text = await readFile(cli.thingsFile, "utf8");
    const title = String(first!.attributes.title);
    await writeFile(cli.thingsFile, text.replaceAll(title, `Fold ${piece}`));
    await runUnread(cli, ["sync"]);
    const log = await readFile(join(cli.testHome, "prjsync.log"), "utf8");
    expect(log).toContain("It holds a part of the NocoDB token");
    expect(log).not.toContain(piece);
  });
});

test("nobody reads a reply to an agent: the log has it, and the issue counts as not shown", async () => {
  await withEveryIssueCli(async (cli) => {
    expect(await runUnread(cli, ["sync", "--agent"])).toBe("exit 0\n");
    const [reply] = await notShown(cli);
    expect(reply).toContain("## Issue i1 ");
    const defer = fillIn(commandWith(reply!, "--defer"), "Which one is it?");
    const early = await cli.run(["resolve", ...defer]);
    expect(early.stdout).toContain("Nothing was changed");
    const now = await cli.run(["resolve", ...defer]);
    expect(now.stdout).not.toContain("Nothing was changed");

    const next = fillIn(commandWith(now.stdout, "--defer"), "And this one?");
    expect(await runUnread(cli, ["resolve", ...next])).toBe("exit 0\n");
    const unread = (await notShown(cli)).at(-1)!;
    const third = fillIn(commandWith(unread, "--defer"), "And the third?");
    const hasty = await cli.run(["resolve", ...third]);
    expect(hasty.stdout).toContain("Nothing was changed");
    const shown = await cli.run(["resolve", ...third]);
    expect(shown.stdout).not.toContain("Nothing was changed");
  });
});

test("nobody reads what changes nothing: it ends quietly, and the log stays as it is", async () => {
  await withSyncCli(async (cli) => {
    for (const args of [["status"], ["sync", "--dry-run"], ["--help"]])
      expect(await runUnread(cli, args)).toBe("exit 0\n");
    expect(
      await Bun.file(join(cli.testHome, "prjsync.log")).exists(),
    ).toBeFalse();
  });
});

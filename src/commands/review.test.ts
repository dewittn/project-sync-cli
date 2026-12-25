import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  leaveUnclearCreation,
  withEveryIssueCli,
} from "../../dev/cli/every-issue-cli.ts";
import { Pty } from "../../dev/cli/pty.ts";
import { withSyncCli } from "../../dev/cli/sync-cli.ts";
import { NAMES } from "../../dev/sync/every-issue.ts";

const LIMIT = 60_000;
const CTRL_C = "\u0003";
const CTRL_D = "\u0004";
const ESCAPE = "\u001b";
const DOWN = `${ESCAPE}[B`;
const UP = `${ESCAPE}[A`;
const PASTED = `${ESCAPE}[200~`;
const END_OF_PASTE = `${ESCAPE}[201~`;
const PASTE_ON = `${ESCAPE}[?2004h`;
const PASTE_OFF = `${ESCAPE}[?2004l`;
const KEYS_APART_MS = 60;
const YES = "Yes, link them";

test.concurrent(
  "a session in a terminal clears a queue with one issue of each kind",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await leaveUnclearCreation(cli);
      const pty = new Pty(cli);
      const child = pty.start(["sync"]);
      await pty.see("Do you want to go through them now?");
      await pty.pick("Yes, go through them now");
      const answers: Record<string, () => Promise<unknown>> = {
        [NAMES.ambiguous]: async () => {
          await pty.pick("High strings.");
          await pty.pick(YES);
        },
        [NAMES.doubled]: async () => {
          await pty.pick("record 5");
          await pty.pick(YES);
        },
        [NAMES.invalid]: async () => {
          await cli.nocodb.addOption("Area", "Nowhere");
          await pty.pick("I have corrected it");
        },
        [NAMES.completed]: () => pty.pick("Set the Status"),
        [NAMES.unmatched]: async () => {
          await pty.pick("Look for another");
          await pty.type("ROWING");
          await pty.pick("Repaint a rowing boat hull");
          await pty.pick(YES);
        },
        [NAMES.conflict]: async () => {
          await pty.pick("Elder wood");
          await pty.pick(YES);
        },
        [NAMES.failing]: async () => {
          cli.nocodb.gate = async () => {};
          await pty.pick("Try again");
        },
        [NAMES.unclear]: async () => {
          await pty.pick("Cross seven rivers");
          await pty.pick(YES);
        },
        [NAMES.merged]: async () => {
          await pty.pick("Type a new text");
          await pty.type("Twelve white swans");
        },
      };
      const merged = [NAMES.unmatched, NAMES.conflict];
      const left = new Set(Object.keys(answers));
      const total = left.size + merged.length;
      for (let turn = 0; turn < total; turn++) {
        await pty.see(" ---\r\n\r\n");
        const title = (await pty.see("\r\n")).trim();
        if (left.delete(title)) await answers[title]!();
        else await pty.pick("Keep the text");
        await pty.see("Done: ");
      }
      await pty.see(`${total} answers are saved. Nothing is waiting for you.`);
      expect(await child.exited).toBe(0);
      expect(pty.screen).not.toContain("Failed: ");
      for (const line of pty.screen.split("\n"))
        expect(Bun.stringWidth(line.split("\r").at(-1)!)).toBeLessThanOrEqual(
          80,
        );
      const again = await cli.run(["sync"]);
      expect(again.stdout).toContain("Nothing is waiting for you.");
      const review = pty.start(["review"]);
      await pty.see("Nothing is waiting for you.");
      expect(await review.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "however the review ends, the terminal is left as it was and what was answered is kept",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const before = await pty.modes();
      const ends: ((child: ReturnType<Pty["start"]>) => void)[] = [
        () => pty.write("q"),
        () => pty.write(CTRL_C),
        () => pty.write(CTRL_D),
        (child) => child.kill("SIGTERM"),
        (child) => child.kill("SIGHUP"),
        (child) => child.kill("SIGINT"),
      ];
      for (const end of ends) {
        const child = pty.start(["review"]);
        await pty.pick("Leave it for now");
        await pty.see("2 of ");
        await pty.see("> ");
        expect(pty.raw.lastIndexOf(PASTE_ON)).toBeGreaterThan(
          pty.raw.lastIndexOf(PASTE_OFF),
        );
        end(child);
        await pty.see("Stopped.");
        expect(await child.exited).toBe(0);
        expect(pty.raw.lastIndexOf(PASTE_OFF)).toBeGreaterThan(
          pty.raw.lastIndexOf(PASTE_ON),
        );
        expect(await pty.modes()).toBe(before);
      }
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "a stop while an answer is carried out waits for that answer",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const reached = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      for (let turn = 0; turn < 3; turn++) await pty.pick("Leave it for now");
      cli.nocodb.gate = async (stage, { method }) => {
        if (stage !== "before" || method === "GET") return;
        reached.resolve();
        await go.promise;
      };
      await pty.pick("Set the Status");
      await reached.promise;
      pty.write(CTRL_C);
      await pty.see("Finishing this answer first");
      go.resolve();
      await pty.see("Done: ");
      await pty.see("Stopped. 1 answer is saved.");
      expect(await child.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "a closed terminal ends the review, and the next one goes on",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      for (let turn = 0; turn < 3; turn++) await pty.pick("Leave it for now");
      await pty.pick("Set the Status");
      await pty.see("Done: ");
      await pty.see("5 of ");
      pty.close();
      await child.exited;
      expect((await cli.run(["sync"])).stdout).toContain("Waiting for you: ");
      expect((await cli.rows()).find(({ Id }) => Id === 7)).toMatchObject({
        Status: "Completed: 2026",
      });
    });
  },
  LIMIT,
);

test.concurrent(
  "The window is closed right after an answer: that answer is carried out, at whatever request and with two signals",
  async () => {
    for (const point of [1, 2, 3, 4, 5])
      await withEveryIssueCli(async (cli) => {
        await cli.run(["sync"]);
        const reached = Promise.withResolvers<void>();
        const go = Promise.withResolvers<void>();
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        for (let turn = 0; turn < 3; turn++) await pty.pick("Leave it for now");
        let count = 0;
        cli.nocodb.gate = async (stage) => {
          if (stage !== "before" || ++count !== point) return;
          reached.resolve();
          await go.promise;
        };
        await pty.pick("Set the Status");
        await reached.promise;
        pty.close();
        for (let turn = 0; turn < 2; turn++) {
          child.kill("SIGHUP");
          await Bun.sleep(40);
        }
        go.resolve();
        expect(await child.exited).toBe(0);
        const journal = await readFile(
          join(cli.testHome, "journal.jsonl"),
          "utf8",
        );
        expect(journal).toMatch(/"event":"choice ended"[^\n]*"outcome":"done"/);
        expect((await cli.rows()).find(({ Id }) => Id === 7)).toMatchObject({
          Status: "Completed: 2026",
        });
      });
  },
  LIMIT,
);

test.concurrent(
  "Text is pasted into a list of choices: nothing is chosen and the question stays",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      await pty.see("> 4  Leave it for now");
      const written = cli.written();
      for (const text of [
        "Phase 3\nof 4\n",
        "Phase 3\rof 4\r",
        "Request 1\r",
        "1\r",
        "1",
        "q",
      ]) {
        const isWhole = text.length > 2;
        for (const pasted of [
          `${PASTED}${text}${END_OF_PASTE}`,
          ...(isWhole ? [text] : []),
        ]) {
          pty.write(pasted);
          await Bun.sleep(80);
        }
      }
      for (const part of [PASTED, "3", "\r", END_OF_PASTE]) {
        pty.write(part);
        await Bun.sleep(80);
      }
      expect(pty.screen).toEndWith("> 4  Leave it for now");
      pty.write(DOWN);
      await pty.see("> 1  Link it to");
      expect(pty.screen).not.toContain("2 of ");
      await Bun.sleep(KEYS_APART_MS);
      pty.write("99\r");
      await pty.see("99 is not on the list");
      await Bun.sleep(KEYS_APART_MS);
      expect(pty.screen).not.toContain("2 of ");
      pty.write("4\r");
      await pty.see("2 of ");
      await pty.see("> ");
      expect(cli.written()).toBe(written);
      await Bun.sleep(KEYS_APART_MS);
      pty.write("q");
      await pty.see("Stopped. 8 questions are still open.");
      expect(await child.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "keys pressed while both sides are read answer nothing, and Ctrl-C then says when the review stops",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      for (const isStopped of [false, true]) {
        const reached = Promise.withResolvers<void>();
        const go = Promise.withResolvers<void>();
        cli.nocodb.gate = async () => {
          reached.resolve();
          await go.promise;
        };
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        await reached.promise;
        for (const key of ["1", "\r", "3", "\r"]) {
          pty.write(key);
          await Bun.sleep(KEYS_APART_MS);
        }
        if (isStopped) {
          pty.write(CTRL_C);
          await pty.see("The review stops when both are read.");
          await pty.see("this can take half");
        }
        go.resolve();
        if (!isStopped) {
          await pty.see("> 4  Leave it for now");
          await Bun.sleep(150);
          expect(pty.screen).not.toContain("2 of ");
          pty.write("q");
        }
        await pty.see("Stopped.");
        expect(await child.exited).toBe(0);
        expect(pty.screen).not.toContain("Finishing this answer");
        pty.close();
      }
    });
  },
  LIMIT,
);

test.concurrent(
  "a sync runs while a question is on screen, and an answer during a sync is refused and asked again",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const review = pty.start(["review"]);
      for (let turn = 0; turn < 3; turn++) await pty.pick("Leave it for now");
      await pty.see("> ");
      expect(await cli.run(["sync"])).toMatchObject({ exitCode: 0 });

      const reached = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      cli.nocodb.gate = async () => {
        reached.resolve();
        await go.promise;
      };
      const sync = cli.start();
      await reached.promise;
      await pty.enter("1");
      await pty.see("A sync is running at the moment");
      go.resolve();
      expect(await sync.exited).toBe(0);
      cli.nocodb.gate = async () => {};
      await pty.pick("Set the Status");
      await pty.see("Done: ");
      await pty.see("> ");
      pty.write("q");
      expect(await review.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "arrows and Return work too, and a number that is not listed chooses nothing",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const child = pty.start(["review"], { NO_COLOR: "1" });
      await pty.see("> 4  Leave it for now");
      pty.write("9");
      await pty.see("9 is not on the list");
      pty.write("\r");
      await Bun.sleep(50);
      pty.write(DOWN);
      await pty.see("> 1  Link it to");
      pty.write(UP);
      await pty.see("> 4  Leave it for now");
      pty.write("\r");
      await pty.see("2 of ");
      await pty.see("> ");
      pty.write("q");
      expect(await child.exited).toBe(0);
      const codes = pty.raw.split(ESCAPE).slice(1);
      expect(codes.filter((code) => /^\[[\d;]*m/.test(code))).toEqual([]);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "without a terminal and in agent mode, one line says what to use instead",
  async () => {
    await withSyncCli(async ({ run, written }) => {
      const without = await run(["review"]);
      expect(without).toMatchObject({ exitCode: 1, stdout: "" });
      expect(without.stderr).toMatch(
        /^Error: [^\n]*needs a terminal[^\n]*`prjsync report`[^\n]*\n$/,
      );
      for (const [args, env] of [
        [["review", "--agent"], {}],
        [["review"], { PRJSYNC_AGENT: "1" }],
      ] as const) {
        const { exitCode, stdout, stderr } = await run([...args], { env });
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toContain("`prjsync sync --agent`");
      }
      expect(written()).toBe(0);
    });
  },
  LIMIT,
);

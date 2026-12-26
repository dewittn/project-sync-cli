import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  leaveUnclearCreation,
  withEveryIssueCli,
} from "../../dev/cli/every-issue-cli.ts";
import { Pty } from "../../dev/cli/pty.ts";
import { type SyncCli, withSyncCli } from "../../dev/cli/sync-cli.ts";
import { NAMES } from "../../dev/sync/every-issue.ts";

const LIMIT = 300_000;
const CTRL_C = "\u0003";
const CTRL_D = "\u0004";
const ESCAPE = "\u001b";
const DOWN = `${ESCAPE}[B`;
const PASTED = `${ESCAPE}[200~`;
const END_OF_PASTE = `${ESCAPE}[201~`;
const PASTE_ON = `${ESCAPE}[?2004h`;
const PASTE_OFF = `${ESCAPE}[?2004l`;
const HOLDS = [
  { every: 15, delay: 225 },
  { every: 60, delay: 500 },
  { every: 120, delay: 225 },
];
const AFTER_WAITING_MS = 300;
const QUIET_MS = 900;
const LINK = "❯ 1  Link to";
const LET_GO = "Let go of Return for a moment, then press it once.";
const COMPLETED = { Status: "Completed: 2026" };

async function findRow({ rows }: SyncCli, id: number) {
  return (await rows()).find(({ Id }) => Id === id);
}

function holdRequests(
  { nocodb }: SyncCli,
  isHeld: (method: string) => boolean,
) {
  const reached = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  nocodb.gate = async (stage, { method }) => {
    if (stage !== "before" || !isHeld(method)) return;
    reached.resolve();
    await go.promise;
  };
  return { reached: reached.promise, release: go.resolve };
}

test.concurrent(
  "a session in a terminal clears a queue with one issue of each kind",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await leaveUnclearCreation(cli);
      const pty = new Pty(cli);
      const child = pty.start(["sync"]);
      await pty.see("Do you want to go through them now?");
      await pty.pick("Yes, go through them now");
      const answers: [string, () => Promise<unknown>][] = [
        [NAMES.unclear, () => pty.pick("Cross seven rivers")],
        [
          NAMES.unmatched,
          async () => {
            await pty.pick("Search the other");
            await pty.seeDrawn("type to filter");
            await pty.press(..."ROWING");
            await pty.seeDrawn("+ Repaint the rowing boat");
            await pty.press("\r");
          },
        ],
        [
          NAMES.ambiguous,
          async () => {
            await pty.pick("record 3");
            await pty.pick("Yes");
          },
        ],
        [
          NAMES.doubled,
          async () => {
            await pty.pick("record 5");
            await pty.pick("Yes");
          },
        ],
        [
          NAMES.conflict,
          async () => {
            await pty.pick("record 4");
            await pty.pick("Yes");
          },
        ],
        [NAMES.completed, () => pty.pick("Set the Status")],
        [
          NAMES.invalid,
          async () => {
            await cli.nocodb.addOption("Area", "Nowhere");
            await pty.pick("It is corrected");
          },
        ],
        [
          NAMES.failing,
          async () => {
            cli.nocodb.gate = async () => {};
            await pty.pick("Try again");
          },
        ],
        [
          NAMES.merged,
          async () => {
            await pty.pick("Type a new text");
            await pty.seeDrawn("Return use it");
            await pty.press(..."Twelve swans", "\r");
          },
        ],
      ];
      for (const [index, [title, answer]] of answers.entries()) {
        await pty.pick(title);
        await pty.seeDrawn("Esc back");
        await answer();
        await pty.seeDrawn(`, ${index + 1} done`);
      }
      for (const title of [NAMES.unmatched, NAMES.conflict]) {
        await pty.pick(title);
        await pty.pick("Keep both");
        if (title === NAMES.unmatched) await pty.seeDrawn("10 done");
      }
      await pty.see("11 answers are saved. Nothing is waiting for you.");
      expect(await child.exited).toBe(0);
      expect(pty.screen).not.toContain("Failed: ");
      expect(pty.drawn.isAlternate).toBe(false);
      expect((await cli.run(["sync"])).stdout).toContain(
        "Nothing is waiting for you.",
      );
      const review = pty.start(["review"]);
      expect(await review.exited).toBe(0);
      expect(pty.drawn.text).toContain("\nNothing is waiting for you.");
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "The Terminal Is Left As It Was: however the review ends, and the summary is on the ordinary screen",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const before = await pty.modes();
      const ends: ((child: ReturnType<Pty["start"]>) => unknown)[] = [
        () => pty.write("q"),
        async () => {
          await pty.press(ESCAPE);
          await pty.seeDrawn("Review  8 open");
          pty.write("q");
        },
        () => pty.write(CTRL_C),
        () => pty.write(CTRL_D),
        (child) => child.kill("SIGTERM"),
        (child) => child.kill("SIGHUP"),
        (child) => child.kill("SIGINT"),
      ];
      for (const [index, end] of ends.entries()) {
        const child = pty.start(["review"]);
        await pty.pick(NAMES.ambiguous);
        await pty.pick("Leave it for now");
        await pty.seeDrawn("left for now");
        if (index % 2) {
          await pty.pick(NAMES.completed);
          await pty.seeDrawn("Set the Status");
        }
        expect(pty.drawn).toMatchObject({
          isAlternate: true,
          isCursorShown: false,
        });
        expect(pty.raw.lastIndexOf(PASTE_ON)).toBeGreaterThan(
          pty.raw.lastIndexOf(PASTE_OFF),
        );
        await end(child);
        expect(await child.exited).toBe(0);
        await pty.seeDrawn("Stopped. 8 questions are still open.");
        expect(pty.drawn).toMatchObject({
          isAlternate: false,
          isCursorShown: true,
        });
        expect(pty.drawn.text).not.toContain("❯");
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
  "an error ends the review with the terminal as it was, and the reason on the ordinary screen",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const before = await pty.modes();
      const child = pty.start(["review"]);
      await pty.pick(NAMES.completed);
      cli.nocodb.gate = async () =>
        Response.json({ msg: "no" }, { status: 400 });
      await pty.pick("Set the Status");
      expect(await child.exited).toBe(1);
      await pty.seeDrawn("Stopped. 8 questions are still open.");
      await pty.seeDrawn("Reading again went wrong too");
      expect(pty.drawn).toMatchObject({
        isAlternate: false,
        isCursorShown: true,
      });
      expect(await pty.modes()).toBe(before);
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
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      await pty.pick(NAMES.completed);
      await pty.seeDrawn("Set the Status");
      const held = holdRequests(cli, (method) => method !== "GET");
      await pty.pick("Set the Status");
      await held.reached;
      pty.write(CTRL_C);
      await pty.seeDrawn("Finishing this answer first");
      held.release();
      expect(await child.exited).toBe(0);
      await pty.seeDrawn("Stopped. 1 answer is saved.");
      expect(pty.drawn.text).toContain(
        "✓ Plant the hedge: Status is “Completed: 2026”",
      );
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
      await pty.pick(NAMES.completed);
      await pty.pick("Set the Status");
      await pty.seeDrawn("1 done");
      pty.close();
      await child.exited;
      expect((await cli.run(["sync"])).stdout).toContain("Waiting for you: 7");
      expect(await findRow(cli, 7)).toMatchObject(COMPLETED);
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
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        await pty.pick(NAMES.completed);
        await pty.seeDrawn("Set the Status");
        let count = 0;
        const held = holdRequests(cli, () => ++count === point);
        await pty.pick("Set the Status");
        await held.reached;
        pty.close();
        for (let turn = 0; turn < 2; turn++) {
          child.kill("SIGHUP");
          await Bun.sleep(40);
        }
        held.release();
        expect(await child.exited).toBe(0);
        const journal = await readFile(
          join(cli.testHome, "journal.jsonl"),
          "utf8",
        );
        expect(journal).toMatch(/"event":"choice ended"[^\n]*"outcome":"done"/);
        expect(await findRow(cli, 7)).toMatchObject(COMPLETED);
      });
  },
  LIMIT,
);

test.concurrent(
  "Only A Deliberate Key Answers: text is pasted into a list of choices, nothing is chosen and the question stays",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      await pty.pick(NAMES.unmatched);
      await pty.seeDrawn("❯ 1  Link to");
      const question = pty.drawn.text;
      const written = cli.written();
      for (const text of [
        "Phase 3\nof 4\n",
        "Phase 3\rof 4\r",
        "Request 1\r",
        "1\r",
        "1",
        "q",
        " ",
      ]) {
        await pty.press(`${PASTED}${text}${END_OF_PASTE}`);
        if (text.length > 2) await pty.press(text);
      }
      await pty.press(PASTED, "3", "\r", END_OF_PASTE);
      expect(pty.drawn.text).toBe(question);
      await pty.press("9", "\r", "99\r");
      expect(pty.drawn.text).toBe(question);
      await pty.press(ESCAPE, "[B");
      expect(pty.pointed).toStartWith(" ❯ 1  ");
      expect(cli.written()).toBe(written);
      pty.write(CTRL_C);
      expect(await child.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "the parts of an arrow key that arrive apart move the pointer and choose nothing",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      await pty.seeDrawn("❯ 1  ");
      for (const part of [ESCAPE, "[", "B"]) {
        pty.write(part);
        await Bun.sleep(10);
      }
      await pty.seeDrawn("❯ 2  ");
      await pty.press(DOWN);
      await pty.seeDrawn("❯ 3  ");
      pty.write("q");
      expect(await child.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "Only A Deliberate Key Answers: Return is held down in the list, the item opens and nothing in it is chosen",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const written = cli.written();
      const hold = async (every: number, delay: number) => {
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        await pty.seeDrawn("❯ 1  ");
        pty.write("\r");
        await Bun.sleep(delay);
        for (let held = 0; held < 1000; held += every) {
          pty.write("\r");
          await Bun.sleep(every);
        }
        await Bun.sleep(AFTER_WAITING_MS);
        expect({ every, delay, text: pty.drawn.text }).toMatchObject({
          text: expect.stringContaining("❯ 1  Link to"),
        });
        pty.write("q");
        expect(await child.exited).toBe(0);
        pty.close();
      };
      for (const { every, delay } of HOLDS) await hold(every, delay);
      expect(cli.written()).toBe(written);
    });
  },
  LIMIT,
);

test.concurrent(
  "Only A Deliberate Key Answers: Return is held for just one repeat, and one thing happens on every screen",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const written = cli.written();
      const holdOnce = async (
        pty: Pty,
        delay: number,
        expected: string,
      ): Promise<void> => {
        await Bun.sleep(QUIET_MS);
        pty.write("\r");
        await Bun.sleep(delay);
        pty.write("\r");
        await Bun.sleep(AFTER_WAITING_MS);
        expect({ delay, pointed: pty.pointed }).toEqual({
          delay,
          pointed: expect.stringContaining(expected),
        });
      };
      for (const delay of [300, 375, 500]) {
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        await pty.seeDrawn("❯ 1  ");
        await holdOnce(pty, delay, "Link to");
        await pty.press(DOWN);
        await holdOnce(pty, delay, "Repaint a rowing");
        await pty.press(ESCAPE);
        await pty.seeDrawn("❯ 2  Search");
        await pty.press(ESCAPE);
        await pty.pick(NAMES.doubled);
        await pty.seeDrawn("❯ 1  Link to");
        await holdOnce(pty, delay, "No, go back");
        await holdOnce(pty, delay, "Link to");
        pty.write("q");
        expect(await child.exited).toBe(0);
        pty.close();
      }
      expect(cli.written()).toBe(written);
    });
  },
  LIMIT,
);

test.concurrent(
  "a Return that is ignored is explained in the last line, until Return counts again",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const child = pty.start(["review"]);
      await pty.seeDrawn("❯ 1  ");
      pty.write("\r");
      await pty.seeDrawn(LINK);
      const question = pty.drawn.text;
      await pty.press(ESCAPE);
      await pty.until(() => !pty.drawn.text.includes(LINK), "the list");
      const isExplained = () => pty.drawn.text.includes(LET_GO);
      for (let tap = 0; tap < 100 && !isExplained(); tap++)
        await pty.press("\r");
      for (let held = 0; held < 1000; held += 100) {
        pty.write("\r");
        await Bun.sleep(100);
        expect(isExplained()).toBe(true);
      }
      await pty.until(() => pty.drawn.text === question, "the keys again");
      await pty.press("\r");
      await pty.seeDrawn("1 done");
      pty.write("q");
      expect(await child.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "The window is closed right after an answer: also when it comes a moment after the key, or Ctrl-C does",
  async () => {
    for (const isClosed of [false, true])
      await withEveryIssueCli(async (cli) => {
        await cli.run(["sync"]);
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        await pty.seeDrawn("❯ 1  ");
        pty.write("\r");
        await pty.seeDrawn("❯ 1  Link to");
        await Bun.sleep(900);
        pty.write("\r");
        await Bun.sleep(30);
        if (isClosed) {
          pty.close();
          child.kill("SIGHUP");
        } else pty.write(CTRL_C);
        expect(await child.exited).toBe(0);
        expect(await findRow(cli, 1)).toMatchObject({
          "Project Name": NAMES.unmatched,
        });
        if (!isClosed) {
          await pty.seeDrawn("Stopped. 1 answer is saved.");
          pty.close();
        }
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
        const held = holdRequests(cli, () => true);
        const pty = new Pty(cli);
        const child = pty.start(["review"]);
        await held.reached;
        await pty.press("1", "\r", "3\r", "\r");
        if (isStopped) {
          pty.write(CTRL_C);
          await pty.seeDrawn("The review stops when both are read.");
        }
        held.release();
        if (!isStopped) {
          await pty.seeDrawn("❯ 1  ");
          await Bun.sleep(300);
          expect(pty.drawn.text).toContain("Review  8 open");
          pty.write("q");
        }
        expect(await child.exited).toBe(0);
        await pty.seeDrawn("Stopped.");
        pty.close();
      }
    });
  },
  LIMIT,
);

test.concurrent(
  "a sync runs while a question is on screen, and an answer during a sync is refused",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli);
      const review = pty.start(["review"]);
      await pty.pick(NAMES.completed);
      await pty.seeDrawn("Set the Status");
      expect(await cli.run(["sync"])).toMatchObject({ exitCode: 0 });

      const held = holdRequests(cli, () => true);
      const sync = cli.start();
      await held.reached;
      await pty.pick("Set the Status");
      await pty.seeDrawn("A sync is running at the moment");
      held.release();
      expect(await sync.exited).toBe(0);
      cli.nocodb.gate = async () => {};
      await pty.pick(NAMES.completed);
      await pty.pick("Set the Status");
      await pty.seeDrawn("Status is “Completed: 2026”");
      pty.write("q");
      expect(await review.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "the window is resized: the question is drawn anew for the new size, with the pointer where it was",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      const pty = new Pty(cli, 120, 30);
      const child = pty.start(["review"]);
      await pty.pick(NAMES.unmatched);
      await pty.seeDrawn("❯ 1  Link to");
      await pty.press(DOWN);
      for (const [columns, rows] of [
        [60, 20],
        [40, 10],
        [140, 40],
      ] as const) {
        pty.resize(columns, rows);
        await pty.until(() => {
          const drawn = pty.drawn.text.split("\n");
          return drawn.at(-1)!.includes("move") && drawn.length === rows;
        }, `${columns} columns`);
        await Bun.sleep(100);
        expect(pty.pointed).toContain("Search the other");
        expect(pty.drawn.text).toContain(NAMES.unmatched);
      }
      pty.write("q");
      expect(await child.exited).toBe(0);
      pty.close();
    });
  },
  LIMIT,
);

test.concurrent(
  "A terminal without colour: no colour is sent, and with colour only the sixteen that a theme sets",
  async () => {
    await withEveryIssueCli(async (cli) => {
      await cli.run(["sync"]);
      for (const env of [{ NO_COLOR: "1" }, {}] as Record<string, string>[]) {
        const pty = new Pty(cli);
        const child = pty.start(["review"], env);
        await pty.pick(NAMES.unmatched);
        const [lost, added] = env.NO_COLOR ? ["-│", "+│"] : ["- ", "+ "];
        await pty.seeDrawn(`${lost}Repaint a rowing boat hull`);
        await pty.seeDrawn(`${added}Repaint the rowing boat`);
        pty.write("q");
        expect(await child.exited).toBe(0);
        const codes = pty.raw
          .split(ESCAPE)
          .flatMap((one) => /^\[([\d;]+)m/.exec(one)?.[1]!.split(";") ?? [])
          .map(Number);
        const colours = [...new Set(codes)].filter((one) => one > 7);
        if (env.NO_COLOR) expect(colours).toEqual([]);
        else expect(colours).not.toEqual([]);
        for (const colour of colours)
          expect([31, 32, 33, 34, 35, 36, 94]).toContain(colour);
        pty.close();
      }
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

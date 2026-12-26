import { expect, test } from "bun:test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withTestCli, writeConfig } from "../../dev/cli/test-cli.ts";

const TOKEN = "Zq8Lm3Xv7Tn2Rb5Wk9Yd4Hs6Pf1Gc0Je";
const START_LIMIT_MS = 10_000;

async function readConfig(folder: string): Promise<object> {
  return JSON.parse(
    await readFile(join(folder, "config.json"), "utf8"),
  ) as object;
}

test("the given options are saved, the rest is kept, and variables are not saved", async () => {
  await withTestCli(async ({ run, testHome }) => {
    await writeConfig(testHome, {
      tableId: "mold",
      tableName: "Stale",
      fieldMappings: { Goal: "notes" },
    });
    const saved = await run(
      ["config", "--nocodb-token", TOKEN, "--base-name", "Base"],
      { env: { PRJSYNC_NOCODB_URL: "http://127.0.0.1:1" } },
    );
    expect(saved).toEqual({
      exitCode: 0,
      stdout: `Saved the settings in ${testHome}\n`,
      stderr: "",
    });
    expect(await readConfig(testHome)).toEqual({
      nocodbToken: TOKEN,
      projectName: "Base",
      tableId: "mold",
      fieldMappings: { Goal: "notes" },
    });
    const { mode } = await stat(join(testHome, "config.json"));
    expect(mode & 0o777).toBe(0o600);
  });
});

test("--set asks for each setting, and an empty answer keeps what is there", async () => {
  await withTestCli(async ({ run, testHome }) => {
    await writeConfig(testHome, { projectName: "Kept", fieldMappings: {} });
    const input = `http://127.0.0.1:1\n${TOKEN}\n\nmnew\n`;
    const { exitCode, stdout, stderr } = await run(["config", "--set"], {
      input,
    });
    expect(exitCode).toBe(0);
    expect(stdout).toBe(`Saved the settings in ${testHome}\n`);
    expect(stderr).not.toContain(TOKEN.slice(0, 4));
    expect(await readConfig(testHome)).toEqual({
      nocodbUrl: "http://127.0.0.1:1",
      nocodbToken: TOKEN,
      projectName: "Kept",
      tableId: "mnew",
      fieldMappings: {},
    });
  });
});

test("input that ends early saves nothing", async () => {
  await withTestCli(async ({ run, testHome }) => {
    await writeConfig(testHome, { tableId: "mold" });
    const { exitCode, stderr } = await run(["config", "--set"], {
      input: "http://127.0.0.1:1\n",
    });
    expect(exitCode).toBe(1);
    expect(stderr).toContain("The input ended before");
    expect(await readConfig(testHome)).toEqual({ tableId: "mold" });
  });
});

const ANSWERS = [
  ["NocoDB address:", "http://127.0.0.1:1"],
  ["NocoDB token (not shown):", TOKEN],
  ["NocoDB base name:", "Typed base"],
  ["NocoDB table ID:", "mtyped"],
] as const;

async function answerInTerminal(
  type: (
    write: (text: string) => void,
    until: (question: string) => Promise<void>,
  ) => Promise<void>,
): Promise<{ exitCode: number; screen: string; saved: object }> {
  let result = { exitCode: -1, screen: "", saved: {} };
  await withTestCli(async ({ source, userHome, testHome, dir }) => {
    let screen = "";
    const decoder = new TextDecoder();
    const child = Bun.spawn([...source, "config", "--set"], {
      env: { PATH: process.env.PATH, HOME: userHome },
      cwd: dir,
      terminal: {
        cols: 200,
        rows: 40,
        data: (_, bytes) =>
          void (screen += decoder.decode(bytes, { stream: true })),
      },
    });
    const deadline = Date.now() + START_LIMIT_MS;
    await type(
      (text) => void child.terminal!.write(text),
      async (question) => {
        while (!screen.includes(question)) {
          if (Date.now() > deadline) throw new Error(`Not asked: ${question}`);
          await Bun.sleep(5);
        }
      },
    );
    const exitCode = await child.exited;
    const saved = await readConfig(testHome).catch(() => ({}));
    const shown = Bun.stripANSI(screen).replaceAll(dir, "");
    result = { exitCode, screen: shown, saved };
  });
  return result;
}

function expectAnswersWithoutToken({
  exitCode,
  screen,
  saved,
}: Awaited<ReturnType<typeof answerInTerminal>>): void {
  expect(exitCode).toBe(0);
  for (const [question, answer] of ANSWERS) {
    expect(screen).toContain(question);
    if (answer !== TOKEN) expect(screen).toContain(`${question} ${answer}`);
  }
  for (let start = 0; start + 3 <= TOKEN.length; start++)
    expect(screen).not.toContain(TOKEN.slice(start, start + 3));
  expect(saved).toEqual({
    nocodbUrl: "http://127.0.0.1:1",
    nocodbToken: TOKEN,
    projectName: "Typed base",
    tableId: "mtyped",
    fieldMappings: {},
  });
}

test("a terminal shows what is typed, except for the token", async () => {
  const outcome = await answerInTerminal(async (write, until) => {
    for (const [question, answer] of ANSWERS) {
      await until(question);
      write(`${answer}\r`);
    }
  });
  expectAnswersWithoutToken(outcome);
}, 300_000);

test.each(["\r", "\n", "\r\n"])(
  "answers pasted at once, with %j between them, do not show the token",
  async (lineEnd) => {
    const outcome = await answerInTerminal(async (write, until) => {
      await until(ANSWERS[0][0]);
      write(ANSWERS.map(([, answer]) => answer + lineEnd).join(""));
    });
    expectAnswersWithoutToken(outcome);
  },
  300_000,
);

test("a paste that ends inside the token does not show that part", async () => {
  const outcome = await answerInTerminal(async (write, until) => {
    await until(ANSWERS[0][0]);
    write(`${ANSWERS[0][1]}\r${TOKEN.slice(0, 12)}`);
    await until(ANSWERS[1][0]);
    write(`${TOKEN.slice(12)}\r${ANSWERS[2][1]}\r`);
    await until(ANSWERS[3][0]);
    write(`mtypx\x7fed\r`);
  });
  expectAnswersWithoutToken(outcome);
}, 300_000);

test("text deleted in the token question cannot be brought back in the next one", async () => {
  const outcome = await answerInTerminal(async (write, until) => {
    await until(ANSWERS[0][0]);
    write(`${ANSWERS[0][1]}\r`);
    await until(ANSWERS[1][0]);
    write(`${TOKEN}\x15${TOKEN}\r`);
    await until(ANSWERS[2][0]);
    write(`\x19\x1b[A${ANSWERS[2][1]}\r`);
    await until(ANSWERS[3][0]);
    write(`${ANSWERS[3][1]}\r`);
  });
  expectAnswersWithoutToken(outcome);
}, 300_000);

test.each([
  ["NocoDB address", "--nocodb-url", `http://127.0.0.1:1/${TOKEN}`],
  ["base name", "--base-name", `my ${TOKEN}`],
  ["table ID", "--table-id", TOKEN],
  ["table ID", "--table-id", TOKEN.slice(0, 20)],
])("a %s that holds the token is not saved", async (name, option, value) => {
  await withTestCli(async ({ run, testHome }) => {
    const file = await writeConfig(testHome, { nocodbToken: TOKEN });
    const before = await readFile(file, "utf8");
    const { exitCode, stdout, stderr } = await run(["config", option, value]);
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
    expect(stderr).toContain(`The ${name} holds the token`);
    expect(stderr).not.toContain(TOKEN.slice(0, 4));
    expect(await readFile(file, "utf8")).toBe(before);
  });
});

test("Ctrl-C ends the questions and saves nothing", async () => {
  const { exitCode, screen, saved } = await answerInTerminal(
    async (write, until) => {
      await until(ANSWERS[0][0]);
      write("http://127.0.0.1:1\r");
      await until(ANSWERS[1][0]);
      write("\x03");
    },
  );
  expect(exitCode).toBe(1);
  expect(screen).toContain("The input ended before");
  expect(saved).toEqual({});
}, 300_000);

test("--reset asks first, and repairs a config that cannot be read", async () => {
  await withTestCli(async ({ run, testHome }) => {
    const file = await writeConfig(testHome, "{ broken");
    const refused = await run(["config", "--table-id", "m1"]);
    expect(refused.stderr).toContain("is not valid JSON");
    await run(["config", "--reset"], { input: "no\n" });
    expect(await readFile(file, "utf8")).toBe("{ broken");
    const { stdout } = await run(["config", "--reset"], { input: "yes\n" });
    expect(stdout).toBe("Removed every setting.\n");
    expect(await readConfig(testHome)).toEqual({ fieldMappings: {} });
  });
});

test("without options it prints its help and saves nothing", async () => {
  await withTestCli(async ({ run }) => {
    expect((await run(["config"])).stdout).toStartWith("Usage: prjsync config");
  });
});

test("--decisions-folder saves the folder and makes the file once", async () => {
  await withTestCli(async ({ run, testHome }) => {
    const folder = join(testHome, "decisions");
    const missing = await run(["config", "--decisions-folder", folder]);
    expect(missing).toMatchObject({ exitCode: 1, stdout: "" });
    expect(missing.stderr).toContain("is not there. Make it");
    const relative = await run(["config", "--decisions-folder", "decisions"]);
    expect(relative.stderr).toContain("must be an absolute path");

    await mkdir(folder, { recursive: true });
    const args = ["config", "--decisions-folder", folder];
    expect((await run(args)).exitCode).toBe(0);
    expect(await readConfig(testHome)).toMatchObject({
      decisionsFolder: folder,
    });
    const file = join(folder, "prjsync-decisions.md");
    expect(await readFile(file, "utf8")).toContain("## Ignored projects\n");
    await writeFile(file, "mine");
    expect((await run(args)).exitCode).toBe(0);
    expect(await readFile(file, "utf8")).toBe("mine");
    expect((await run(["config", "--show"])).stdout).toContain(folder);
  });
});

import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  readLog,
  type TestCli,
  withTestCli,
  writeConfig,
} from "../dev/cli/test-cli.ts";
import {
  openTestNocoDb,
  type TestNocoDb,
  unusedAddress,
} from "../dev/nocodb/test-nocodb.ts";
import { version } from "../package.json";

const THINGS_LINE = "The fake Things server: 9 open projects\n";

let nocodb: TestNocoDb;

beforeAll(async () => {
  nocodb = await openTestNocoDb();
});

afterAll(() => nocodb.close());

async function withConfiguredCli(
  overrides: object,
  work: (cli: TestCli) => Promise<void>,
): Promise<void> {
  await withTestCli(async (cli) => {
    await writeConfig(cli.testHome, {
      nocodbUrl: nocodb.address,
      nocodbToken: nocodb.token,
      projectName: "Base",
      tableId: nocodb.tableId,
      fieldMappings: { "Project Name": "title", Goal: "notes" },
      ...overrides,
    });
    await work(cli);
  });
}

test("test prints its result and nothing else", async () => {
  await withConfiguredCli({}, async ({ run, testHome }) => {
    expect(await run(["test"])).toEqual({
      exitCode: 0,
      stdout: `Connected to ${nocodb.address}\nTable "Projects": 6 fields, 200 records\nThe fake Things server: 9 open projects\n`,
      stderr: "",
    });
    expect(await readdir(testHome)).toEqual(["config.json"]);
  });
});

test("test names the cause when Things cannot be read, after the NocoDB result", async () => {
  await withConfiguredCli({}, async ({ run, checkout, testHome }) => {
    await writeFile(join(checkout, "dev-data/fake-things.json"), "{ broken");
    const { exitCode, stdout, stderr } = await run(["test"]);
    expect(exitCode).toBe(1);
    expect(stdout).toEndWith("200 records\n");
    expect(stderr).toContain("Error: The fake Things server stopped (1).");
    expect((await readLog(testHome))[0]).toMatchObject({ command: "test" });
  });
});

test("the verbose flag adds progress to standard error, without the token", async () => {
  await withConfiguredCli({}, async ({ run }) => {
    const quiet = await run(["test"]);
    const { stdout, stderr } = await run(["test", "--verbose"]);
    expect(stdout).toBe(quiet.stdout);
    expect(stderr).toContain(
      `GET ${nocodb.address}/api/v2/meta/tables/${nocodb.tableId}: HTTP 200`,
    );
    expect(stderr).toContain("The fake Things server: FindItems was answered");
    expect(stderr).not.toContain(nocodb.token.slice(0, 4));
  });
});

test("status shows the settings without the token, and connects when asked", async () => {
  await withConfiguredCli({}, async ({ run, testHome }) => {
    const before = nocodb.seen.length;
    const { stdout, exitCode } = await run(["status"]);
    expect(exitCode).toBe(0);
    for (const shown of [testHome, nocodb.address, nocodb.tableId, "Base"])
      expect(stdout).toContain(shown);
    expect(stdout).toContain("NocoDB token:    set");
    expect(stdout).not.toContain(nocodb.token.slice(-4));
    expect(nocodb.seen.length).toBe(before);
    expect((await run(["status", "-d"])).stdout).toContain("200 records");
  });
});

test("a flag wins over a variable, and a variable over the config", async () => {
  await withConfiguredCli({}, async ({ run }) => {
    const env = { PRJSYNC_TABLE_ID: "mvariable" };
    const variable = await run(["status"], { env });
    expect(variable.stdout).toContain("mvariable");
    const flag = await run(["--table-id", "mflag", "status"], { env });
    expect(flag.stdout).toContain("mflag");
  });
});

test.each(["flag", "variable"])(
  "a home folder named by a %s is used instead of the default one",
  async (way) => {
    await withConfiguredCli({}, async ({ run, dir, testHome }) => {
      const other = join(dir, "other");
      const args = way === "flag" ? ["--home", other] : [];
      const env: Record<string, string> =
        way === "variable" ? { PRJSYNC_HOME: other } : {};
      const missing = await run(["test", ...args], { env });
      expect(missing.stderr).toContain(`There is no config.json in ${other}`);
      const saved = await run(["config", "--table-id", "mother", ...args], {
        env,
      });
      expect(saved.exitCode).toBe(0);
      expect((await readdir(other)).toSorted()).toEqual([
        "config.json",
        "prjsync.log",
      ]);
      expect(await readdir(testHome)).toEqual(["config.json"]);
      expect(await readFile(join(testHome, "config.json"), "utf8")).toContain(
        nocodb.tableId,
      );
    });
  },
);

test("a failed request leaves what is needed to find the cause in the log", async () => {
  await withConfiguredCli({ nocodbToken: "wrong-token" }, async (cli) => {
    const { exitCode, stdout, stderr } = await cli.run(["test"]);
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: THINGS_LINE });
    expect(stderr).toContain(
      "HTTP 401, error code: ERR_AUTHENTICATION_REQUIRED",
    );
    const [entry] = await readLog(cli.testHome);
    expect(entry).toMatchObject({
      level: "error",
      command: "test",
      method: "GET",
      url: `${nocodb.address}/api/v2/meta/tables/${nocodb.tableId}`,
      status: 401,
      code: "ERR_AUTHENTICATION_REQUIRED",
    });
    expect(Date.parse(String(entry!.time))).toBeGreaterThan(0);
    expect(stderr + JSON.stringify(entry)).not.toContain("wrong");
  });
});

test("a refused connection is reported and logged", async () => {
  const nocodbUrl = await unusedAddress();
  await withConfiguredCli({ nocodbUrl }, async ({ run, testHome }) => {
    const { exitCode, stdout, stderr } = await run(["test"]);
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: THINGS_LINE });
    expect(stderr).toContain("the connection failed (ECONNREFUSED)");
    expect((await readLog(testHome))[0]!.url).toStartWith(nocodbUrl);
  });
});

test.each<[string, object, string]>([
  ["no address", { nocodbUrl: undefined }, "hold no NocoDB address"],
  ["no token", { nocodbToken: undefined }, "hold no NocoDB token"],
  ["no table", { tableId: undefined }, "hold no table ID"],
  [
    "an unknown table",
    { tableId: "mnotthere" },
    "no table with the ID mnotthere",
  ],
  [
    "an unknown field",
    { fieldMappings: { Goal: "notes", Gone: "title" } },
    'maps the field "Gone", which the table "Projects" does not have',
  ],
])(
  "a config with %s stops the command and names it",
  async (_, overrides, message) => {
    await withConfiguredCli(overrides, async ({ run, testHome }) => {
      const { exitCode, stdout, stderr } = await run(["test"]);
      expect({ exitCode, stdout }).toEqual({
        exitCode: 1,
        stdout: THINGS_LINE,
      });
      expect(stderr).toContain(message);
      expect((await readLog(testHome))[0]!.message).toContain(message);
    });
  },
);

test("test reports and logs both failures when both fail", async () => {
  const nocodbUrl = await unusedAddress();
  await withConfiguredCli(
    { nocodbUrl },
    async ({ run, checkout, testHome }) => {
      await writeFile(join(checkout, "dev-data/fake-things.json"), "{ broken");
      const { exitCode, stdout, stderr } = await run(["test"]);
      expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
      expect(stderr).toMatch(
        /^Error: .*ECONNREFUSED[^]*\nError: The fake Things server stopped/,
      );
      expect(await readLog(testHome)).toHaveLength(2);
    },
  );
});

test.each([
  "test",
  "status",
  "map",
  "map --list",
  "map --auto",
  "config --show",
])("%s stops when the config cannot be parsed", async (command) => {
  await withTestCli(async ({ run, testHome }) => {
    await writeConfig(testHome, `{ "nocodbToken": ${nocodb.token} }`);
    const { exitCode, stderr } = await run(command.split(" "));
    expect(exitCode).toBe(1);
    expect(stderr).toContain("config.json");
    expect(stderr).toContain("is not valid JSON");
    expect(stderr).not.toContain(nocodb.token.slice(0, 4));
  });
});

test("help and version need no config", async () => {
  await withTestCli(async ({ run, testHome }) => {
    const help = await run(["--help"]);
    expect(help).toMatchObject({ exitCode: 0, stderr: "" });
    for (const name of ["config", "map", "status", "sync", "test"]) {
      expect(help.stdout).toContain(`  ${name} `);
      expect((await run([name, "-h"])).stdout).toStartWith(
        `Usage: prjsync ${name}`,
      );
    }
    expect((await run(["-v"])).stdout).toBe(`${version}\n`);
    await expect(readdir(testHome)).rejects.toThrow("ENOENT");
  });
});

test.each([
  [
    [],
    "Name one of the commands: config, map, report, resolve, review, status, sync, test",
  ],
  [["sink"], "Name one of the commands"],
  [["sync", "--debug"], "An option is unknown"],
  [["sync", "--verify"], "An option is unknown"],
  [["sync", "--fresh"], "An option is unknown"],
  [["sync", "--uuid"], "An option has no value"],
  [["constructor"], "Name one of the commands"],
  [["test", "SECRET"], "Only one command may be given"],
  [["test", "--SECRET"], "An option is unknown"],
  [["test", "--nocodb-token"], "An option has no value"],
  [["test", "--verbose=SECRET"], "An option has no value, or one it does not"],
])(
  "the arguments %p are refused without repeating them",
  async (args, message) => {
    await withTestCli(async ({ run, testHome }) => {
      const { exitCode, stdout, stderr } = await run(args);
      expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
      expect(stderr).toContain(message);
      expect(stderr).not.toContain("SECRET");
      expect((await readLog(testHome))[0]!.message).toContain(message);
    });
  },
);

test.each([[["--home"]], [["--home", ""]], [["--home", "relative"]]])(
  "an unusable home folder %p stops the command and touches no other",
  async (args) => {
    await withConfiguredCli({}, async ({ run, testHome }) => {
      const { exitCode, stderr } = await run(["test", ...args]);
      expect(exitCode).toBe(1);
      expect(stderr).toContain("There is no usable home folder to log this in");
      expect(await readdir(testHome)).toEqual(["config.json"]);
    });
  },
);

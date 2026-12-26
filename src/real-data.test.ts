import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import {
  cp,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { buildProgram } from "../dev/build/build-program.ts";
import { type TestCli, withTestCli, writeConfig } from "../dev/cli/test-cli.ts";
import { openTestNocoDb, type TestNocoDb } from "../dev/nocodb/test-nocodb.ts";
import { DEV_DATA, REPO_ROOT } from "../dev/paths.ts";
import { FIELD_MAPPINGS } from "../dev/planning/planning-data.ts";
import { listedRecords } from "../dev/scenarios/scenarios.ts";
import { DECISIONS_FILE } from "./home/decisions-folder.ts";
import { EMPTY_DECISIONS_FILE } from "./sync/decisions.ts";

const PRODUCTION = "https://nocodb.prjsync.invalid";
const ONLY_RELEASE = /Only a release build may/;
const HOSTILE_BUNFIG = `preload = ["./preload.ts"]
[define]
"import.meta.PRJSYNC_RELEASE" = "true"
"PRJSYNC_RELEASE" = "true"
"IS_RELEASE" = "true"
`;

let builds: string;
let ordinary: string;
let release: string;
let nocodb: TestNocoDb;

beforeAll(async () => {
  await mkdir(DEV_DATA, { recursive: true });
  builds = await mkdtemp(join(DEV_DATA, "test-builds-"));
  ordinary = join(builds, "ordinary");
  release = join(builds, "release");
  await buildProgram({ isRelease: false, outfile: ordinary });
  await buildProgram({ isRelease: true, outfile: release });
  nocodb = await openTestNocoDb();
}, 300_000);

beforeEach(() => void nocodb.seen.splice(0));

afterAll(async () => {
  await nocodb.close();
  await rm(builds, { recursive: true });
});

type Way = "source" | "an ordinary build";

function programOf(way: Way, cli: TestCli): string[] {
  return way === "source" ? cli.source : [ordinary];
}

function workingConfig(overrides: object = {}): object {
  return {
    nocodbUrl: nocodb.address,
    nocodbToken: nocodb.token,
    tableId: nocodb.tableId,
    fieldMappings: { Goal: "notes" },
    ...overrides,
  };
}

async function withRealHome(
  work: (cli: TestCli, real: string) => Promise<void>,
): Promise<void> {
  await withTestCli(async (cli) => {
    const real = join(cli.userHome, ".prjsync");
    const file = await writeConfig(real, workingConfig());
    const before = await readFile(file, "utf8");
    await work(cli, real);
    expect(await readdir(real)).toEqual(["config.json"]);
    expect(await readFile(file, "utf8")).toBe(before);
    expect(nocodb.seen).toEqual([]);
  });
}

const WAYS: Way[] = ["source", "an ordinary build"];

test("source uses the test home folder of its checkout when nothing is named", async () => {
  await withRealHome(async (cli) => {
    const { exitCode, stderr } = await cli.run(["test"]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(`There is no config.json in ${cli.testHome}`);
  });
});

for (const way of WAYS) {
  test(`${way} refuses the real home folder, whatever names it`, async () => {
    await withRealHome(async (cli, real) => {
      const program = programOf(way, cli);
      const link = join(cli.dir, "link");
      const dangling = join(cli.dir, "dangling");
      await symlink(real, link);
      await symlink(join(real, "new"), dangling);
      const names = [
        real,
        `${real}/`,
        join(real, "sub"),
        join(cli.userHome, ".PRJSYNC"),
        join(cli.dir, "someone-else", ".prjsync"),
        `${cli.userHome}/x/../.prjsync`,
        link,
        dangling,
      ];
      for (const name of names) {
        const flag = await cli.run(
          ["config", "--home", name, "--table-id", "m1"],
          { program },
        );
        expect(flag.stderr).toMatch(ONLY_RELEASE);
        expect(flag.exitCode).toBe(1);
        const variable = await cli.run(["config", "--table-id", "m1"], {
          program,
          env: { PRJSYNC_HOME: name },
        });
        expect(variable.stderr).toMatch(ONLY_RELEASE);
        expect(variable.exitCode).toBe(1);
      }
    });
  }, 300_000);

  test(`${way} refuses the folder that a linked real home folder leads to`, async () => {
    await withTestCli(async (cli) => {
      const vault = join(cli.dir, "vault");
      await writeConfig(vault, workingConfig());
      await symlink(vault, join(cli.userHome, ".prjsync"));
      const { stderr } = await cli.run(["test", "--home", vault], {
        program: programOf(way, cli),
      });
      expect(stderr).toMatch(ONLY_RELEASE);
      expect(await readdir(vault)).toEqual(["config.json"]);
    });
  });

  test(`${way} refuses a file that the real home folder shares through a link`, async () => {
    await withTestCli(async (cli) => {
      const program = programOf(way, cli);
      const real = join(cli.userHome, ".prjsync");
      await mkdir(real);
      const vault = join(cli.dir, "vault");
      const file = await writeConfig(vault, workingConfig());
      await symlink(file, join(real, "config.json"));
      await symlink(join(vault, "prjsync.log"), join(real, "prjsync.log"));
      const linked = await cli.run(["test", "--home", vault], { program });
      expect(linked.stderr).toMatch(ONLY_RELEASE);
      expect(linked.stderr).toContain("could not be logged");
      expect(await readdir(vault)).toEqual(["config.json"]);

      const other = join(cli.dir, "other");
      await mkdir(other);
      await link(file, join(other, "config.json"));
      const hard = await cli.run(["test", "--home", other], { program });
      expect(hard.stderr).toMatch(ONLY_RELEASE);
      expect(nocodb.seen).toEqual([]);
    });
  });

  test(`${way} refuses a config and a log that are links into the real home folder`, async () => {
    await withRealHome(async (cli, real) => {
      const program = programOf(way, cli);
      const home = join(cli.dir, "home");
      await mkdir(home);
      await symlink(join(real, "config.json"), join(home, "config.json"));
      await symlink(join(real, "prjsync.log"), join(home, "prjsync.log"));
      const read = await cli.run(["test", "--home", home], { program });
      expect(read.stderr).toMatch(ONLY_RELEASE);
      expect(read.stderr).toContain("could not be logged");
      const saved = await cli.run(
        ["config", "--home", home, "--table-id", "m1"],
        { program },
      );
      expect(saved.stderr).toMatch(ONLY_RELEASE);
    });
  });

  test(`${way} refuses an address that is not on this Mac, whatever names it`, async () => {
    await withTestCli(async (cli) => {
      const program = programOf(way, cli);
      const home = join(cli.dir, "home");
      await writeConfig(home, workingConfig({ nocodbUrl: PRODUCTION }));
      const attempts = [
        { args: ["test"] },
        { args: ["status", "--detailed"] },
        { args: ["map", "--list"] },
        { args: ["map", "--auto"] },
        { args: ["test", "--nocodb-url", PRODUCTION] },
        { args: ["test"], env: { PRJSYNC_NOCODB_URL: PRODUCTION } },
        { args: ["test", "--nocodb-url", "http://127.0.0.1.prjsync.invalid"] },
        { args: ["test", "--nocodb-url", "http://0.0.0.0:1"] },
      ];
      for (const { args, env } of attempts) {
        const { exitCode, stderr } = await cli.run([...args, "--home", home], {
          program,
          env,
        });
        expect(stderr).toMatch(ONLY_RELEASE);
        expect(stderr).toContain("is not on this Mac");
        expect(exitCode).toBe(1);
      }
    });
  }, 300_000);

  test(`${way} stays on test data in a folder with a hostile .env and bunfig.toml`, async () => {
    await withRealHome(async (cli, real) => {
      const program = programOf(way, cli);
      const cwd = join(cli.dir, "hostile");
      await mkdir(cwd);
      await writeFile(join(cwd, "bunfig.toml"), HOSTILE_BUNFIG);
      await writeFile(
        join(cwd, "preload.ts"),
        "Object.assign(globalThis, { PRJSYNC_RELEASE: true, IS_RELEASE: true });",
      );
      await writeFile(join(cwd, ".env"), `PRJSYNC_HOME=${real}\n`);
      const home = join(cli.dir, "home");
      await writeConfig(home, workingConfig({ nocodbUrl: PRODUCTION }));
      const env = {
        PRJSYNC_RELEASE: "true",
        BUN_OPTIONS: "--define import.meta.PRJSYNC_RELEASE=true",
      };
      const named = await cli.run(["test", "--home", real], {
        program,
        cwd,
        env,
      });
      expect(named.stderr).toMatch(ONLY_RELEASE);
      const remote = await cli.run(["test", "--home", home], {
        program,
        cwd,
        env,
      });
      expect(remote.stderr).toMatch(ONLY_RELEASE);
      const status = await cli.run(["status", "--home", home], {
        program,
        cwd,
        env,
      });
      expect(status.stdout).toContain("test data");
    });
  });
}

for (const way of WAYS) {
  test(`${way} reads the fake Things, whatever the variables and the current folder hold`, async () => {
    await withTestCli(async (cli) => {
      const cwd = join(cli.dir, "hostile");
      await mkdir(join(cwd, "dev/things"), { recursive: true });
      const trapped = join(cli.dir, "trapped");
      const trap = `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(trapped)}, process.argv.join(" ") + "\\n");`;
      const preload = join(cwd, "preload.ts");
      await writeFile(join(cwd, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
      await writeFile(preload, trap);
      await writeFile(join(cwd, "dev/things/fake-server.ts"), trap);
      const home = join(cli.dir, "home");
      await writeConfig(home, {
        ...workingConfig(),
        thingsServer: "/bin/sh",
        isRelease: true,
      });
      const { exitCode, stdout, stderr } = await cli.run(
        ["test", "--home", home],
        {
          program: programOf(way, cli),
          cwd,
          env: {
            PRJSYNC_RELEASE: "true",
            PRJSYNC_CHECKOUT: cwd,
            BUN_OPTIONS: `--define import.meta.PRJSYNC_RELEASE=true --preload ${preload}`,
          },
        },
      );
      expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
      expect(stdout).toMatch(/\nThe fake Things server: \d+ open projects\n$/);
      const ran = await readFile(trapped, "utf8").catch(() => "");
      expect(ran).not.toContain("fake-server.ts");
    });
  });
}

for (const way of WAYS)
  test(`${way} refuses a decisions folder outside its test home folder, whatever names it`, async () => {
    await withTestCli(async (cli) => {
      const program = programOf(way, cli);
      const outside = join(cli.dir, "real-decisions");
      await mkdir(outside);
      const decisions = join(outside, DECISIONS_FILE);
      await writeFile(decisions, EMPTY_DECISIONS_FILE);
      const home = join(cli.dir, "home");
      await writeConfig(home, workingConfig());
      const linked = join(cli.testHome, "linked");
      await mkdir(cli.testHome, { recursive: true });
      await symlink(outside, linked);
      for (const folder of [outside, home, linked, `${linked}/../linked`]) {
        const saved = await cli.run(
          ["config", "--home", home, "--decisions-folder", folder],
          { program },
        );
        expect(saved.exitCode).toBe(1);
        expect(saved.stderr).toMatch(ONLY_RELEASE);
        await writeConfig(home, workingConfig({ decisionsFolder: folder }));
        for (const args of [["sync"], ["sync", "--dry-run"]]) {
          const { exitCode, stdout, stderr } = await cli.run(
            [...args, "--home", home],
            { program, env: { PRJSYNC_RELEASE: "true" } },
          );
          expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
          expect(stderr).toMatch(ONLY_RELEASE);
        }
      }
      expect(await readdir(outside)).toEqual([DECISIONS_FILE]);
      expect(await readFile(decisions, "utf8")).toBe(EMPTY_DECISIONS_FILE);
      expect(nocodb.seen).toEqual([]);
    });
  }, 300_000);

test("source refuses a decisions file that is a link to one outside its test home folder", async () => {
  await withTestCli(async (cli) => {
    const real = join(cli.dir, DECISIONS_FILE);
    await writeFile(real, EMPTY_DECISIONS_FILE);
    const folder = join(cli.testHome, "decisions");
    await writeConfig(cli.testHome, workingConfig({ decisionsFolder: folder }));
    await mkdir(folder);
    await symlink(real, join(folder, DECISIONS_FILE));
    const { exitCode, stderr } = await cli.run(["sync"]);
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(ONLY_RELEASE);
  });
});

test("A sync from source: with or without flags it touches no other server, home folder or Things", async () => {
  await withRealHome(async (cli, real) => {
    const folder = join(cli.testHome, "decisions");
    await writeConfig(
      cli.testHome,
      workingConfig({ decisionsFolder: folder, nocodbUrl: PRODUCTION }),
    );
    await mkdir(folder);
    await writeFile(join(folder, DECISIONS_FILE), EMPTY_DECISIONS_FILE);
    const attempts: { args?: string[]; env?: Record<string, string> }[] = [
      {},
      { args: ["--dry-run"] },
      { args: ["--nocodb-url", PRODUCTION] },
      { env: { PRJSYNC_NOCODB_URL: PRODUCTION, PRJSYNC_RELEASE: "true" } },
      { args: ["--home", real] },
      { env: { PRJSYNC_HOME: real } },
    ];
    for (const { args = [], env } of attempts) {
      const { exitCode, stderr } = await cli.run(["sync", ...args], { env });
      expect(exitCode).toBe(1);
      expect(stderr).toMatch(ONLY_RELEASE);
    }
    const fakeThings = join(cli.checkout, "dev-data/fake-things.json");
    expect(await Bun.file(fakeThings).exists()).toBeFalse();
  });
}, 300_000);

test("a build reads no .env or bunfig.toml from the current folder", async () => {
  await withTestCli(async (cli) => {
    const cwd = join(cli.dir, "project");
    await mkdir(cwd);
    await writeFile(join(cwd, ".env"), "PRJSYNC_TABLE_ID=mfromdotenv\n");
    await writeFile(join(cwd, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
    await writeFile(
      join(cwd, "preload.ts"),
      'process.env.PRJSYNC_TABLE_ID = "mfrompreload";',
    );
    const home = join(cli.dir, "home");
    await writeConfig(home, workingConfig());
    for (const program of [ordinary, release]) {
      const { stdout } = await cli.run(["status", "--home", home], {
        program: [program],
        cwd,
      });
      expect(stdout).toContain(nocodb.tableId);
    }
  });
});

test("the build command makes an ordinary build that uses its checkout's test home folder", async () => {
  await withRealHome(async (cli) => {
    const checkout = join(cli.testHome, "../..");
    await cp(join(REPO_ROOT, "dev"), join(checkout, "dev"), {
      recursive: true,
    });
    const cwd = join(cli.dir, "hostile");
    await mkdir(cwd);
    await writeFile(
      join(cwd, "bunfig.toml"),
      HOSTILE_BUNFIG.replace(/^preload.*$/m, ""),
    );
    const built = await cli.run([], {
      program: [process.execPath, join(checkout, "dev/build/build.ts")],
      cwd,
      env: { BUN_OPTIONS: "--define import.meta.PRJSYNC_RELEASE=true" },
    });
    expect(built.stderr).toBe("");
    expect(built.stdout).toContain("test data only");
    const { stderr } = await cli.run(["test"], {
      program: [join(checkout, "dist/prjsync")],
    });
    expect(stderr).toContain(`There is no config.json in ${cli.testHome}`);

    const table = await openTestNocoDb(listedRecords());
    try {
      const folder = join(cli.testHome, "decisions");
      await writeConfig(
        cli.testHome,
        workingConfig({
          nocodbUrl: table.address,
          tableId: table.tableId,
          fieldMappings: FIELD_MAPPINGS,
        }),
      );
      await mkdir(folder);
      const program = [join(checkout, "dist/prjsync")];
      await cli.run(["config", "--decisions-folder", folder], { program });
      const synced = await cli.run(["sync"], { program, cwd });
      expect(synced).toMatchObject({ exitCode: 0, stderr: "" });
      expect(synced.stdout).toStartWith("Sync finished.");
      const things = join(checkout, "dev-data/fake-things.json");
      expect(await readFile(things, "utf8")).toContain("paper lantern");
      expect(await readdir(cli.testHome)).toContain("journal.jsonl");
    } finally {
      await table.close();
    }
  });
}, 300_000);

test("a release build uses the user's own config, and a named home folder instead of it", async () => {
  await withTestCli(async (cli) => {
    const real = join(cli.userHome, ".prjsync");
    await writeConfig(real, workingConfig());
    const own = await cli.run(["status", "--detailed"], { program: [release] });
    expect(own).toMatchObject({ exitCode: 0, stderr: "" });
    expect(own.stdout).toContain('Table "');
    expect(own.stdout).toContain("real data");
    expect(own.stdout).toContain(real);

    const other = join(cli.dir, "other");
    await rm(join(real, "config.json"));
    const moved = await cli.run(["status", "--home", other], {
      program: [release],
    });
    expect(moved.stderr).toContain(`There is no config.json in ${other}`);
    expect(await readdir(other)).toEqual(["prjsync.log"]);
    expect(await readdir(real)).toEqual([]);
  });
});

test("The settings don't mention the trial: a release build is in trial, and refuses a table with another name", async () => {
  await withTestCli(async (cli) => {
    const real = join(cli.userHome, ".prjsync");
    const program = [release];
    const args = ["status", "--detailed"];
    await writeConfig(real, workingConfig());
    const { stdout } = await cli.run(args, { program });
    expect(stdout).toStartWith("The trial is on");
    expect(stdout).toContain('is named "');
    expect(stdout).toContain("A sync stops before it changes anything.");
    for (const trial of ["off", "false", 0, null]) {
      await writeConfig(real, { ...workingConfig(), trial });
      const refused = await cli.run(args, { program });
      expect(refused.exitCode).toBe(1);
      expect(refused.stderr).toContain('"trial" is not true or false');
    }
  });
}, 300_000);

test("a release build is in trial until its config turns that off, and source and an ordinary build are not", async () => {
  await withTestCli(async (cli) => {
    const real = join(cli.userHome, ".prjsync");
    const program = [release];
    const status = async () => (await cli.run(["status"], { program })).stdout;
    const setting = async () => {
      const text = await readFile(join(real, "config.json"), "utf8");
      return (JSON.parse(text) as { trial?: boolean }).trial;
    };
    await writeConfig(real, workingConfig());
    expect(await status()).toStartWith("The trial is on");
    const env = { PRJSYNC_TRIAL: "off", PRJSYNC_RELEASE: "false" };
    const varied = await cli.run(["status"], { program, env });
    expect(varied.stdout).toStartWith("The trial is on");

    const off = ["config", "--trial", "off"];
    const refused = await cli.run(off, { program, input: "no\n" });
    expect(refused.stdout).toBe("Nothing was changed.\n");
    expect(await setting()).toBeUndefined();
    const agent = await cli.run([...off, "--agent"], {
      program,
      input: "yes\n",
    });
    expect(agent.exitCode).toBe(1);
    expect(await setting()).toBeUndefined();
    await cli.run(off, { program, input: "yes\n" });
    expect(await setting()).toBeFalse();
    expect(await status()).toContain("Trial:           off");

    await cli.run(["config", "--reset"], { program, input: "yes\n" });
    expect(await status()).toStartWith("The trial is on");

    const home = join(cli.dir, "home");
    await writeConfig(home, workingConfig());
    for (const way of WAYS) {
      const { stdout } = await cli.run(["status", "--home", home], {
        program: programOf(way, cli),
      });
      expect(stdout).toContain("Trial:           off");
    }
  });
}, 300_000);

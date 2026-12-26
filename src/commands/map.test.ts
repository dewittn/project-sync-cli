import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  readLog,
  type TestCli,
  withTestCli,
  writeConfig,
} from "../../dev/cli/test-cli.ts";
import {
  openTestNocoDb,
  type TestNocoDb,
  unusedAddress,
} from "../../dev/nocodb/test-nocodb.ts";

let nocodb: TestNocoDb;

beforeAll(async () => {
  nocodb = await openTestNocoDb([]);
});

afterAll(() => nocodb.close());

async function withMappings(
  fieldMappings: Record<string, string>,
  work: (cli: TestCli, mappings: () => Promise<unknown>) => Promise<void>,
  nocodbUrl = nocodb.address,
): Promise<void> {
  await withTestCli(async (cli) => {
    const file = await writeConfig(cli.testHome, {
      nocodbUrl,
      nocodbToken: nocodb.token,
      tableId: nocodb.tableId,
      fieldMappings,
    });
    await work(cli, async () => {
      const saved = JSON.parse(await readFile(file, "utf8")) as {
        fieldMappings: unknown;
      };
      return saved.fieldMappings;
    });
  });
}

test("--list draws the mappings and the table's fields", async () => {
  await withMappings({ Goal: "notes", Status: "status" }, async ({ run }) => {
    const { exitCode, stdout, stderr } = await run(["map", "--list"]);
    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
    for (const line of [
      "  │ title (Project Title) │ ────→ │ (not mapped)     │",
      "  │ notes            │ ←───→ │ Goal             │",
      "  │ status           │ ←──── │ Status           │",
      "  Things.notes                ←───→ NocoDB.Goal\n",
      "  Currently mapped:\n    • Goal ✓\n    • Status ✓\n",
      "  Available but not mapped:\n    • Area\n    • Id\n",
    ])
      expect(stdout).toContain(line);
  });
});

test("--list shows and logs a mapping to a property that Things lacks", async () => {
  await withMappings({ Goal: "color" }, async ({ run, testHome }) => {
    const { stdout } = await run(["map", "-l"]);
    expect(stdout).toContain("Invalid Mappings (they stop every sync)");
    expect(stdout).toContain("No sync runs until they are removed");
    expect(stdout).not.toContain("ignored");
    expect(stdout).toContain("Things.color      → NocoDB.Goal");
    expect((await readLog(testHome))[0]).toMatchObject({
      level: "warning",
      message: expect.stringContaining('"Goal" to "color" stops every sync'),
    });
  });
});

test("--list warns and goes on when NocoDB does not answer", async () => {
  await withMappings(
    { Goal: "notes" },
    async ({ run, testHome }) => {
      const { exitCode, stdout, stderr } = await run(["map", "--list"]);
      expect(exitCode).toBe(0);
      expect(stdout).toContain("NocoDB.Goal");
      expect(stderr).toStartWith(
        "Warning: The table's fields could not be read",
      );
      expect((await readLog(testHome))[0]).toMatchObject({
        level: "warning",
        method: "GET",
        url: expect.stringContaining(`/meta/tables/${nocodb.tableId}`),
        problem: expect.stringContaining("ECONNREFUSED"),
      });
    },
    await unusedAddress(),
  );
});

test("--add replaces the mapping that the property had, with a warning", async () => {
  await withMappings({ Goal: "notes" }, async ({ run, testHome }, mappings) => {
    const { exitCode, stdout, stderr } = await run([
      "map",
      "--add",
      "Project Name:notes",
    ]);
    expect(exitCode).toBe(0);
    expect(stdout).toStartWith(
      "✓ Added mapping: Things.notes → NocoDB.Project Name\n",
    );
    expect(stderr).toContain('was mapped to "Goal" and now goes to');
    expect(await mappings()).toEqual({ "Project Name": "notes" });
    expect((await readLog(testHome))[0]!.level).toBe("warning");
  });
});

test.each([
  ["Goal", "must look like"],
  ["Goal:color", 'no property "color"'],
  ["Gone:notes", 'has no field "Gone"'],
])("--add %s is refused and changes nothing", async (mapping, message) => {
  await withMappings({ Area: "area" }, async ({ run }, mappings) => {
    const { exitCode, stderr } = await run(["map", "--add", mapping]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(message);
    expect(await mappings()).toEqual({ Area: "area" });
  });
});

test("a mapping to a field that the table lacks stops --list, and --remove repairs it", async () => {
  await withMappings(
    { Gone: "title", Goal: "notes" },
    async ({ run }, mappings) => {
      const stopped = await run(["map", "--list"]);
      expect(stopped).toMatchObject({ exitCode: 1, stdout: "" });
      expect(stopped.stderr).toContain('prjsync map --remove "Gone"');
      const { exitCode, stdout } = await run(["map", "--remove", "Gone"]);
      expect(exitCode).toBe(0);
      expect(stdout).toStartWith("✓ Removed mapping for: Gone\n");
      expect(await mappings()).toEqual({ Goal: "notes" });
      const again = await run(["map", "--remove", "Gone"]);
      expect(again.exitCode).toBe(1);
      expect(again.stderr).toContain('no mapping for the field "Gone"');
    },
  );
});

test("a saved change exits 0 and warns about what is still wrong", async () => {
  const stale = { Gone: "title", Away: "id", Goal: "notes" };
  await withMappings(stale, async ({ run, testHome }, mappings) => {
    const removed = await run(["map", "--remove", "Gone"]);
    expect(removed.exitCode).toBe(0);
    expect(removed.stdout).toBe("✓ Removed mapping for: Gone\n");
    expect(removed.stderr).toStartWith("Warning: The change is saved. ");
    expect(removed.stderr).toContain('prjsync map --remove "Away"');
    expect(await mappings()).toEqual({ Away: "id", Goal: "notes" });
    expect((await readLog(testHome))[0]!.level).toBe("warning");
    const added = await run(["map", "--add", "Area:area"]);
    expect(added.exitCode).toBe(0);
    const asked = await run(["map"], { input: "\n".repeat(6) });
    expect(asked.exitCode).toBe(0);
    expect((await run(["map", "--list"])).exitCode).toBe(1);
  });
});

test("--reset with a refused address says that the change is saved", async () => {
  await withMappings(
    { Goal: "notes" },
    async ({ run }, mappings) => {
      const reset = await run(["map", "--reset"], { input: "yes\n" });
      expect(reset.exitCode).toBe(0);
      expect(reset.stderr).toContain("The change is saved. ");
      expect(reset.stderr).toContain("Only a release build may");
      expect(await mappings()).toEqual({});
    },
    "https://nocodb.prjsync.invalid",
  );
});

test("a saved change exits 0 when the log cannot be written", async () => {
  await withMappings(
    { Gone: "title", Away: "id" },
    async ({ run, testHome }) => {
      await mkdir(join(testHome, "prjsync.log"));
      const { exitCode, stderr } = await run(["map", "--remove", "Gone"]);
      expect(exitCode).toBe(0);
      expect(stderr).toContain("could not be logged");
    },
  );
});

test("--auto maps only fields that the table has", async () => {
  await withMappings({}, async ({ run }, mappings) => {
    expect((await run(["map", "--auto"])).exitCode).toBe(0);
    expect(await mappings()).toEqual({
      "Project Name": "title",
      "Things UUID": "id",
      Goal: "notes",
      Area: "area",
      Status: "status",
    });
    const { stdout } = await run(["map", "--list"]);
    expect(stdout).not.toContain("No sync runs until");
  });
});

test("--list shows only the mappings in the config, and names what a sync misses", async () => {
  await withMappings({ Goal: "notes" }, async ({ run }) => {
    const { stdout } = await run(["map", "--list"]);
    expect(stdout).not.toContain("NocoDB.Area");
    expect(stdout).toContain("No sync runs until this is corrected");
    for (const property of ["title", "id", "status"])
      expect(stdout).toContain(`  ${property} is not mapped. `);
    for (const property of ["area", "notes"])
      expect(stdout).not.toContain(`  ${property} is not mapped. `);
  });
});

test("--list names a property that goes to two fields", async () => {
  await withMappings(
    { Goal: "title", "Project Name": "title" },
    async ({ run }) => {
      const { stdout } = await run(["map", "--list"]);
      expect(stdout).toContain("title is mapped to 2 fields.");
    },
  );
});

test("--clean removes mappings to properties that Things lacks", async () => {
  await withMappings(
    { Goal: "notes", Area: "color" },
    async ({ run }, mappings) => {
      expect((await run(["map", "--clean"])).stdout).toStartWith(
        "✓ Removed 1 invalid mapping(s)\n",
      );
      expect(await mappings()).toEqual({ Goal: "notes" });
      expect((await run(["map", "--clean"])).stdout).toBe(
        "✓ No invalid mappings found\n",
      );
    },
  );
});

test("--reset asks first", async () => {
  await withMappings({ Goal: "notes" }, async ({ run }, mappings) => {
    const no = await run(["map", "--reset"], { input: "no\n" });
    expect(no.stdout).toBe("Reset cancelled.\n");
    expect(await mappings()).toEqual({ Goal: "notes" });
    await run(["map", "--reset"], { input: "yes\n" });
    expect(await mappings()).toEqual({});
  });
});

test("without options it asks for each field, and Enter keeps the mapping", async () => {
  await withMappings({ Goal: "notes" }, async ({ run }, mappings) => {
    const input = "area\n\n\ntitle\ncolor\nid\n";
    const { exitCode, stdout, stderr } = await run(["map"], { input });
    expect(exitCode).toBe(0);
    expect(stdout).toStartWith("✓ Project field mappings saved\n");
    expect(stderr).toContain("'Goal' map to? (current: notes):");
    expect(stderr).toContain('no property "color", so "Status" is left');
    expect(await mappings()).toEqual({
      Goal: "notes",
      Area: "area",
      "Project Name": "title",
      "Things UUID": "id",
    });
  });
});

test.each([
  ["the questions", [], ["Goal' map to?"], "\r"],
  ["--reset", ["--reset"], ["Reset all field mappings?"], "yes\r"],
])(
  "Ctrl-C stops map after %s while NocoDB does not answer",
  async (_, options, questions, answer) => {
    let requests = 0;
    const answersBeforeHanging = options.length ? 0 : 1;
    using server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        ++requests > answersBeforeHanging
          ? new Promise<Response>(() => {})
          : Response.json({
              title: "Projects",
              columns: [{ title: "Goal", pk: true }],
            }),
    });
    await withMappings(
      { Goal: "notes" },
      async ({ source, userHome, dir }) => {
        let screen = "";
        const child = Bun.spawn([...source, "map", ...options], {
          env: { PATH: process.env.PATH, HOME: userHome },
          cwd: dir,
          terminal: {
            data: (_terminal, bytes) =>
              void (screen += new TextDecoder().decode(bytes)),
          },
        });
        const until = async (isReady: () => boolean) => {
          const deadline = Date.now() + 20_000;
          while (!isReady() && Date.now() < deadline) await Bun.sleep(5);
          expect(isReady()).toBeTrue();
        };
        try {
          for (const question of questions) {
            await until(() => screen.includes(question));
            child.terminal!.write(answer);
          }
          await until(() => requests > answersBeforeHanging);
          child.terminal!.write("\x03");
          await until(() => child.exitCode !== null || child.killed);
          expect(child.signalCode).toBe("SIGINT");
        } finally {
          child.kill("SIGKILL");
        }
      },
      `http://127.0.0.1:${server.port}`,
    );
  },
  20_000,
);

test("input that ends early changes no mapping", async () => {
  await withMappings({ Goal: "notes" }, async ({ run }, mappings) => {
    const { exitCode } = await run(["map"], { input: "area\n" });
    expect(exitCode).toBe(1);
    expect(await mappings()).toEqual({ Goal: "notes" });
  });
});

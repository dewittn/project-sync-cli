import { expect, test } from "bun:test";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { REPO_ROOT } from "../paths.ts";
import { withScratchDir } from "../scratch-dir.ts";

async function lintSource(code: string, file = "src/later.ts") {
  return withScratchDir(async (dir) => {
    for (const name of ["bunfig.toml", "tsconfig.json", "lint"])
      await cp(join(REPO_ROOT, name), join(dir, name), { recursive: true });
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), `${code}\n`);
    const child = Bun.spawn(
      [process.execPath, "lint", "--no-script", "--max-warnings", "0", "src"],
      { cwd: dir, stdout: "pipe", stderr: "pipe" },
    );
    const text =
      (await new Response(child.stdout).text()) +
      (await new Response(child.stderr).text());
    return { exitCode: await child.exited, text };
  });
}

test("a module that opens nothing passes the linter", async () => {
  const { exitCode, text } = await lintSource(
    'import { join } from "node:path";\nexport const name = join("a", "b");',
  );
  expect(text).toContain("1 file");
  expect(exitCode).toBe(0);
});

test.each([
  'export const x = () => fetch("http://127.0.0.1");',
  'export const x = () => Bun.write("a", "b");',
  "export const x = globalThis;",
  'export { readFile } from "node:fs/promises";',
  'export const x = () => import("node:fs");',
  'export const x = (): unknown => require("node:fs");',
  'export const x = () => process.getBuiltinModule("node:fs");',
  'export const x = () => process["getBuiltinModule"]("node:fs");',
  "export const { getBuiltinModule } = process;",
  'export { getBuiltinModule } from "node:process";',
  "export const x = import.meta.require;",
  'export { spawn } from "node:child_process";',
  'export { spawn } from "child_process";',
  'export { $ } from "bun";',
  'export { DatabaseSync } from "node:sqlite";',
  'export { Database } from "bun:sqlite";',
  'export const x = () => process.binding("spawn_sync");',
  'export const x = () => process.execve!("/bin/ls", ["ls"]);',
  'export const x = () => process["execve"]!("/bin/ls", ["ls"]);',
  "export const x = () => process.dlopen({ exports: {} }, 'a.node');",
  "export const x = () => (process as { _kill?: () => void })._kill;",
  "export const x = () => process.mainModule;",
  "const { execve } = process;\nexport const x = execve;",
  "const p = process;\nexport const x = p;",
  'export const x = () => global.Bun.spawn(["ls"]);',
  "const { Bun: b } = global;\nexport const x = b;",
  "export const x = () => self;",
  "const load = require;\nexport const x = load;",
  'export const x = (): unknown => module.require("node:fs");',
  'export const x = (): unknown => eval("Bun");',
  'export const x = new Function("return Bun");',
  'export const x = new Worker("./a.ts");',
  "export const x = import.meta;",
  'export const x = import.meta["require"];',
])("the linter refuses a later file in src/ that holds %s", async (code) => {
  const { exitCode, text } = await lintSource(code);
  expect(exitCode).toBe(1);
  expect(text).toMatch(/no-restricted-/);
});

const SPAWN = 'export { spawn } from "node:child_process";';

test("only the file that starts the Things server may start a program", async () => {
  expect((await lintSource(SPAWN, "src/things/server.ts")).exitCode).toBe(0);
  const attempts = [
    ["src/things/things.ts", SPAWN],
    ["src/things/other/server.ts", SPAWN],
    ["src/home/home.ts", SPAWN],
    ["src/home/home.ts", 'export { spawn } from "bun";'],
    ["src/home/home.ts", 'export * as bun from "bun";'],
    ["src/release.ts", SPAWN],
    ["src/release.ts", 'import { $ } from "bun";\nexport const x = $;'],
    ["src/nocodb/nocodb.ts", SPAWN],
    ["src/nocodb/nocodb.ts", 'export const x = () => Bun.spawn(["ls"]);'],
    ["src/nocodb/nocodb.ts", "export const x = () => global.Bun.$`ls`;"],
    ["src/things/server.ts", "export const x = process.execve;"],
    ["src/things/server.ts", 'export { readFile } from "node:fs/promises";'],
    ["src/things/server.ts", 'export const x = () => Bun.spawn(["ls"]);'],
    ["src/home/home.ts", 'export { Database } from "bun:sqlite";'],
  ];
  for (const [file, code] of attempts) {
    const { exitCode, text } = await lintSource(code!, file);
    expect({ file, code, exitCode }).toEqual({ file, code, exitCode: 1 });
    expect(text).toMatch(/no-restricted-/);
  }
}, 300_000);

const LOCK_CODE = [
  'process.on("SIGINT", () => process.exit(130));',
  'process.off("SIGINT", () => {});',
  "process.kill(1, 0);",
  "process.exitCode = 1;",
];

test("src/home/ may handle signals and ask whether a process is alive", async () => {
  const { exitCode, text } = await lintSource(
    LOCK_CODE.join("\n"),
    "src/home/lock.ts",
  );
  expect({ exitCode, text }).toMatchObject({ exitCode: 0 });
  for (const code of LOCK_CODE.slice(0, 3))
    for (const file of ["src/later.ts", "src/things/server.ts"])
      expect((await lintSource(code, file)).text).toMatch(/no-restricted-/);
});

test.each([
  "process.kill(1);",
  "process.kill(1, 9);",
  "process.kill(1, -0);",
  'process.kill(1, "0");',
  'process.kill(1, "SIGTERM");',
  "process.kill(...([1, 9] as const));",
  "export const kill = process.kill;",
  "process.kill.call(process, 1, 9);",
  "[1].forEach(process.kill);",
  'process["kill"](1, 0);',
  "const { kill } = process;\nkill(1, 9);",
  'process.execve!("/bin/ls", ["ls"]);',
])("src/home/ may not hold %s", async (code) => {
  const { exitCode, text } = await lintSource(code, "src/home/lock.ts");
  expect(exitCode).toBe(1);
  expect(text).toMatch(/no-restricted-/);
});

import { expect, test } from "bun:test";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { REPO_ROOT } from "../paths.ts";
import { withScratchDir } from "../scratch-dir.ts";

async function lintSource(code: string) {
  return withScratchDir(async (dir) => {
    for (const name of ["bunfig.toml", "tsconfig.json", "lint"])
      await cp(join(REPO_ROOT, name), join(dir, name), { recursive: true });
    await mkdir(join(dir, "src"));
    await writeFile(join(dir, "src/later.ts"), `${code}\n`);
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
])("the linter refuses a later file in src/ that holds %s", async (code) => {
  const { exitCode, text } = await lintSource(code);
  expect(exitCode).toBe(1);
  expect(text).toMatch(/no-restricted-/);
});

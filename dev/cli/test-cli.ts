import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { REPO_ROOT } from "../paths.ts";
import { withScratchDir } from "../scratch-dir.ts";

const COPIED = ["src", "dev/things", "dev/scenarios", "package.json"];

export type Run = { exitCode: number; stdout: string; stderr: string };
type RunOptions = {
  program?: string[];
  env?: Record<string, string>;
  cwd?: string;
  input?: string;
};

export type TestCli = {
  dir: string;
  checkout: string;
  userHome: string;
  testHome: string;
  source: string[];
  run: (args: string[], options?: RunOptions) => Promise<Run>;
};

export async function withTestCli(
  work: (cli: TestCli) => Promise<void>,
): Promise<void> {
  await withScratchDir(async (dir) => {
    const checkout = join(dir, "checkout");
    const userHome = join(dir, "user");
    const cwd = join(dir, "elsewhere");
    await mkdir(userHome);
    await mkdir(cwd);
    for (const name of COPIED)
      await cp(join(REPO_ROOT, name), join(checkout, name), {
        recursive: true,
      });
    const source = [process.execPath, join(checkout, "src/main.ts")];
    await work({
      dir,
      checkout,
      userHome,
      testHome: join(checkout, "dev-data/test-home"),
      source,
      run: (args, options = {}) =>
        runProgram(args, { program: source, cwd, ...options }, userHome),
    });
  });
}

export async function writeConfig(
  folder: string,
  values: object | string,
): Promise<string> {
  await mkdir(folder, { recursive: true });
  const file = join(folder, "config.json");
  const text = typeof values === "string" ? values : JSON.stringify(values);
  await writeFile(file, text);
  return file;
}

export async function readLog(
  folder: string,
): Promise<Record<string, unknown>[]> {
  const text = await readFile(join(folder, "prjsync.log"), "utf8");
  return text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function runProgram(
  args: string[],
  { program = [], env = {}, cwd, input = "" }: RunOptions,
  userHome: string,
): Promise<Run> {
  const child = Bun.spawn([...program, ...args], {
    env: { PATH: process.env.PATH, HOME: userHome, ...env },
    cwd,
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

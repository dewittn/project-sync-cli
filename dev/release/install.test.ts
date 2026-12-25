import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { REPO_ROOT } from "../paths.ts";
import { withScratchDir } from "../scratch-dir.ts";

const ASSET = "prjsync-macos-arm64";
const SCRIPT = join(REPO_ROOT, "install.sh");
const OLD = "#!/bin/bash\necho old\n";
const NEW = "#!/bin/bash\necho 2.0.0\n";
const SYSTEM_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

type Files = Record<string, string>;
type Installed = { exitCode: number; said: string };

const served = new Map<string, Files>();
let server: ReturnType<typeof startServer>;
let opened = 0;

function startServer() {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const [, set = "", name = ""] = new URL(request.url).pathname.split("/");
      const file = served.get(set)?.[name];
      return new Response(file, { status: file === undefined ? 404 : 200 });
    },
  });
}

beforeAll(() => void (server = startServer()));
afterAll(() => server.stop(true));

function sumOf(text: string): string {
  const hash = new Bun.CryptoHasher("sha256").update(text).digest("hex");
  return `${hash}  ${ASSET}\n`;
}

function release(program = NEW, sum = sumOf(program)): Files {
  return { [ASSET]: program, [`${ASSET}.sha256`]: sum };
}

async function withUser(
  work: (user: {
    home: string;
    target: string;
    install: (files: Files, path?: string) => Promise<Installed>;
  }) => Promise<void>,
): Promise<void> {
  await withScratchDir(async (home) => {
    await work({
      home,
      target: join(home, ".local/bin/prjsync"),
      async install(files, path = SYSTEM_PATH) {
        const set = `set${++opened}`;
        served.set(set, files);
        const child = Bun.spawn(["/bin/bash"], {
          env: {
            HOME: home,
            PATH: path,
            TMPDIR: home,
            PRJSYNC_DOWNLOAD_URL: `http://127.0.0.1:${server.port}/${set}`,
          },
          cwd: home,
          stdin: Bun.file(SCRIPT),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        return { exitCode, said: stdout + stderr };
      },
    });
  });
}

test("Installing for one user: it lands in that user's own folder and no administrator password is asked for", async () => {
  expect(await readFile(SCRIPT, "utf8")).not.toMatch(/^\s*(exec )?sudo /m);
  await withUser(async ({ home, target, install }) => {
    const { exitCode, said } = await install(release());
    expect({ exitCode, said }).toMatchObject({ exitCode: 0 });
    expect(said).toContain(`Installed prjsync 2.0.0 in ${target}`);
    expect(await readFile(target, "utf8")).toBe(NEW);
    const { mode, uid } = await stat(target);
    expect(mode & 0o777).toBe(0o755);
    expect(uid).toBe(process.getuid!());
    expect(await readdir(home)).toEqual([".local"]);
    expect(await readdir(join(home, ".local/bin"))).toEqual(["prjsync"]);
  });
});

const FAULTY: [name: string, files: Files, said: string][] = [
  [
    "another program than the SHA-256 says",
    release(NEW, sumOf(OLD)),
    "damaged",
  ],
  ["no SHA-256", { [ASSET]: NEW }, "could not be downloaded"],
  [
    "no program",
    { [`${ASSET}.sha256`]: sumOf(NEW) },
    "could not be downloaded",
  ],
  [
    "a page instead of a SHA-256",
    release(NEW, "<html>\n"),
    "does not hold one",
  ],
  ["an empty SHA-256", release(NEW, ""), "does not hold one"],
  [
    "a program that does not start",
    release("#!/bin/bash\nexit 1\n"),
    "does not start",
  ],
];

test.each(FAULTY)("%s: the old program stays", async (_, files, words) => {
  await withUser(async ({ home, target, install }) => {
    await mkdir(join(home, ".local/bin"), { recursive: true });
    await writeFile(target, OLD);
    await chmod(target, 0o755);
    const { exitCode, said } = await install(files);
    expect(exitCode).toBe(1);
    expect(said).toContain("prjsync was not installed: ");
    expect(said).toContain(words);
    expect(await readFile(target, "utf8")).toBe(OLD);
    expect(await readdir(home)).toEqual([".local"]);
    expect(await readdir(join(home, ".local/bin"))).toEqual(["prjsync"]);
  });
});

test("an old program is replaced, and nothing is said about a PATH that is right", async () => {
  await withUser(async ({ home, target, install }) => {
    const folder = join(home, ".local/bin");
    await mkdir(folder, { recursive: true });
    await writeFile(target, OLD);
    await chmod(target, 0o755);
    const { exitCode, said } = await install(
      release(),
      `${folder}:${SYSTEM_PATH}`,
    );
    expect(exitCode).toBe(0);
    expect(said).not.toContain("PATH");
    expect(await readFile(target, "utf8")).toBe(NEW);
  });
});

test("a folder that is not in PATH, or a prjsync that comes before it, is mentioned", async () => {
  await withUser(async ({ home, install }) => {
    const folder = join(home, ".local/bin");
    const missing = await install(release());
    expect(missing.said).toContain(`${folder} is not in your PATH.`);
    expect(missing.said).toContain('export PATH="$HOME/.local/bin:$PATH"');

    const first = join(home, "first");
    await mkdir(first);
    await writeFile(join(first, "prjsync"), OLD);
    await chmod(join(first, "prjsync"), 0o755);
    const hidden = await install(
      release(),
      `${first}:${folder}:${SYSTEM_PATH}`,
    );
    expect(hidden.said).toContain(
      `Another prjsync comes first in your PATH: ${join(first, "prjsync")}.`,
    );
  });
});

test("a script that was cut off on the way does nothing", async () => {
  const text = await readFile(SCRIPT, "utf8");
  await withScratchDir(async (home) => {
    for (const share of [0.3, 0.6, 0.9, 0.98]) {
      const child = Bun.spawn(["/bin/bash"], {
        env: { HOME: home, PATH: SYSTEM_PATH, TMPDIR: home },
        cwd: home,
        stdin: new Blob([text.slice(0, Math.floor(text.length * share))]),
        stdout: "ignore",
        stderr: "ignore",
      });
      await child.exited;
      expect(await readdir(home)).toEqual([]);
    }
  });
});

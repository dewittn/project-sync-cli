import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { withScratchDir } from "../../dev/scratch-dir.ts";
import { Home } from "./home.ts";

async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

test("a file that is not there reads as undefined, and nothing is made", async () => {
  await withScratchDir(async (dir) => {
    const home = await Home.open(join(dir, "home"));
    expect(await home.read("config.json")).toBeUndefined();
    expect(await readdir(dir)).toEqual([]);
  });
});

test("written files are for their owner only, also over a readable one", async () => {
  await withScratchDir(async (dir) => {
    const folder = join(dir, "home");
    const home = await Home.open(folder);
    await home.append("prjsync.log", "one\n");
    await home.append("prjsync.log", "two\n");
    await writeFile(join(folder, "config.json"), "old", { mode: 0o644 });
    await home.write("config.json", "new");
    expect(await home.read("config.json")).toBe("new");
    expect(await home.read("prjsync.log")).toBe("one\ntwo\n");
    expect((await readdir(folder)).toSorted()).toEqual([
      "config.json",
      "prjsync.log",
    ]);
    expect(await modeOf(folder)).toBe(0o700);
    expect(await modeOf(join(folder, "config.json"))).toBe(0o600);
    expect(await modeOf(join(folder, "prjsync.log"))).toBe(0o600);
  });
});

test("reading a file that others can read closes it to them", async () => {
  await withScratchDir(async (dir) => {
    const file = join(dir, "config.json");
    await writeFile(file, "{}");
    await chmod(file, 0o644);
    await (await Home.open(dir)).read("config.json");
    expect(await modeOf(file)).toBe(0o600);
  });
});

test("a linked file stays a link when it is saved", async () => {
  await withScratchDir(async (dir) => {
    const folder = join(dir, "home");
    const target = join(dir, "target.json");
    await mkdir(folder);
    await writeFile(target, "old");
    await symlink(target, join(folder, "config.json"));
    await (await Home.open(folder)).write("config.json", "new");
    expect(await readFile(target, "utf8")).toBe("new");
  });
});

test("a relative folder is refused", async () => {
  await expect(Home.open("home")).rejects.toThrow("must be an absolute path");
  await expect(Home.open("~/home")).rejects.toThrow("must be an absolute path");
});

test("a folder named .prjsync is refused in any letter case, also before it exists", async () => {
  await withScratchDir(async (dir) => {
    for (const name of [".prjsync", ".PrjSync", ".prjsync/sub"])
      await expect(Home.open(join(dir, name))).rejects.toThrow(
        "Only a release build may use it",
      );
    expect(await readdir(dir)).toEqual([]);
  });
});

test("a file that cannot be read or written is named with the cause", async () => {
  await withScratchDir(async (dir) => {
    await mkdir(join(dir, "config.json"));
    const home = await Home.open(dir);
    const cause = new RegExp(`${join(dir, "config.json")} cannot be used \\(E`);
    await expect(home.read("config.json")).rejects.toThrow(cause);
    await expect(home.write("config.json", "x")).rejects.toThrow(cause);
    await expect(home.append("config.json", "x")).rejects.toThrow(cause);
    expect(await readdir(dir)).toEqual(["config.json"]);
  });
});

test("a durable line is added at the end, and a cut-off one can be taken away", async () => {
  await withScratchDir(async (dir) => {
    const home = await Home.open(join(dir, "home"));
    await home.appendDurably("journal.jsonl", "é1\n");
    await home.appendDurably("journal.jsonl", "é2");
    expect(await modeOf(join(home.folder, "journal.jsonl"))).toBe(0o600);
    expect(await home.read("journal.jsonl")).toBe("é1\né2");
    await home.shorten("journal.jsonl", 4);
    expect(await home.read("journal.jsonl")).toBe("é1\n");
  });
});

test("only one can hold a lock, and it is free again after its release", async () => {
  await withScratchDir(async (dir) => {
    const first = await Home.open(dir);
    const second = await Home.open(dir);
    const lock = await first.lock("sync.lock");
    await lock!.describe("a long description\n");
    await lock!.describe("short\n");
    expect(await second.lock("sync.lock")).toBeUndefined();
    expect(await second.read("sync.lock")).toBe("short\n");
    await lock!.release();
    const next = await second.lock("sync.lock");
    expect(next).toBeDefined();
    await next!.release();
  });
});

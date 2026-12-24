import {
  appendFile,
  chmod,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { isStandaloneExecutable } from "bun";
import { errorCode, Failure } from "../failure.ts";
import { IS_RELEASE } from "../release.ts";
import type { HomeFile } from "./files.ts";
import { Lock } from "./lock.ts";
import { REAL_HOME, resolveAllowed } from "./real-home.ts";

const OWNER_ONLY = 0o600;
const OWNER_ONLY_FOLDER = 0o700;
const OTHERS = 0o077;

export class Home {
  readonly folder: string;

  private constructor(folder: string) {
    this.folder = folder;
  }

  static async open(named?: string): Promise<Home> {
    if (named !== undefined && !isAbsolute(named))
      throw new Failure("The home folder must be an absolute path.");
    return new Home(await resolveAllowed(named ?? defaultFolder()));
  }

  async read(name: HomeFile): Promise<string | undefined> {
    const file = await this.#locate(name);
    return withFile(file, async () => {
      try {
        const text = await readFile(file, "utf8");
        if ((await stat(file)).mode & OTHERS) await chmod(file, OWNER_ONLY);
        return text;
      } catch (error) {
        if (errorCode(error) === "ENOENT") return undefined;
        throw error;
      }
    });
  }

  async write(name: HomeFile, text: string): Promise<void> {
    const file = await this.#locate(name);
    const unfinished = `${file}.${process.pid}.tmp`;
    await withFile(file, async () => {
      await makeFolder(file);
      try {
        await writeFile(unfinished, text, { mode: OWNER_ONLY, flag: "wx" });
        await rename(unfinished, file);
      } finally {
        await rm(unfinished, { force: true });
      }
    });
  }

  async append(name: HomeFile, text: string): Promise<void> {
    const file = await this.#locate(name);
    await withFile(file, async () => {
      await makeFolder(file);
      await appendFile(file, text, { mode: OWNER_ONLY });
    });
  }

  async appendDurably(name: HomeFile, text: string): Promise<void> {
    const file = await this.#locate(name);
    await withFile(file, async () => {
      await makeFolder(file);
      const handle = await open(file, "a", OWNER_ONLY);
      try {
        await handle.appendFile(text);
        await handle.sync();
      } finally {
        await handle.close();
      }
    });
  }

  async shorten(name: HomeFile, bytes: number): Promise<void> {
    const file = await this.#locate(name);
    await withFile(file, () => truncate(file, bytes));
  }

  async lock(name: HomeFile): Promise<Lock | undefined> {
    const file = await this.#locate(name);
    return withFile(file, async () => {
      await makeFolder(file);
      return Lock.take(file);
    });
  }

  #locate(name: HomeFile): Promise<string> {
    return resolveAllowed(join(this.folder, name));
  }
}

export function defaultFolder(): string {
  if (IS_RELEASE) return REAL_HOME;
  if (!isStandaloneExecutable)
    return join(import.meta.dir, "../../dev-data/test-home");
  const built = import.meta.PRJSYNC_TEST_HOME;
  if (built) return built;
  throw new Failure(
    "This build has no test home folder. Make it with `bun run build`, or name a folder with --home.",
  );
}

async function makeFolder(file: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: OWNER_ONLY_FOLDER });
}

async function withFile<T>(file: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure(`${file} cannot be used (${errorCode(error)}).`);
  }
}

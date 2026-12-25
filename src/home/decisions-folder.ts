import {
  access,
  constants,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, sep } from "node:path";
import { errorCode, Failure } from "../failure.ts";
import { IS_RELEASE } from "../release.ts";
import { defaultFolder } from "./home.ts";
import { fold, followLinks, resolveAllowed } from "./real-home.ts";

export const DECISIONS_FILE = "prjsync-decisions.md";
export const TRIAL_DECISIONS_FILE = "prjsync-trial-decisions.md";

export class DecisionsFolder {
  readonly folder: string;
  readonly file: string;

  private constructor(folder: string, isTrial: boolean) {
    this.folder = folder;
    this.file = join(folder, isTrial ? TRIAL_DECISIONS_FILE : DECISIONS_FILE);
  }

  static async open(
    named: string,
    { isTrial }: { isTrial: boolean },
  ): Promise<DecisionsFolder> {
    if (!isAbsolute(named))
      throw new Failure("The decisions folder must be an absolute path.");
    const folder = await resolveForThisBuild(named);
    const found = await stat(folder).catch(() => undefined);
    if (!found?.isDirectory())
      throw new Failure(
        `The decisions folder ${named} is not there. Make it, or name another one with \`prjsync config --decisions-folder <folder>\`.`,
      );
    return new DecisionsFolder(folder, isTrial);
  }

  async read(): Promise<string | undefined> {
    const file = await resolveForThisBuild(this.file);
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if (errorCode(error) === "ENOENT") return undefined;
      throw cannotBeUsed(file, error);
    }
  }

  async checkWritable(): Promise<void> {
    const file = await resolveForThisBuild(this.file);
    try {
      await access(file, constants.W_OK);
      await access(dirname(file), constants.W_OK);
    } catch (error) {
      throw cannotBeUsed(file, error);
    }
  }

  async edit(change: (text: string) => string): Promise<string> {
    const file = await resolveForThisBuild(this.file);
    const unfinished = `${file}.prjsync-unfinished`;
    try {
      const before = await readFile(file);
      const old = before.toString("utf8");
      const text = change(old);
      if (text === old) return old;
      await rm(unfinished, { force: true });
      const { mode } = await stat(file);
      const handle = await open(unfinished, "wx", mode);
      try {
        await handle.chmod(mode);
        await handle.writeFile(text);
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (!before.equals(await readFile(file)))
        throw new Failure(
          `${file} was edited at the same moment, so prjsync left it alone. Run the command again.`,
        );
      await rename(unfinished, file);
      return text;
    } catch (error) {
      await rm(unfinished, { force: true }).catch(() => {});
      throw error instanceof Failure ? error : cannotBeUsed(file, error);
    }
  }

  async createIfMissing(text: string): Promise<boolean> {
    const file = await resolveForThisBuild(this.file);
    try {
      await writeFile(file, text, { flag: "wx" });
      return true;
    } catch (error) {
      if (errorCode(error) === "EEXIST") return false;
      throw cannotBeUsed(file, error);
    }
  }
}

async function resolveForThisBuild(path: string): Promise<string> {
  const target = await resolveAllowed(path);
  if (IS_RELEASE) return target;
  const testHome = await followLinks(defaultFolder());
  if (fold(target).startsWith(fold(testHome) + sep)) return target;
  throw new Failure(
    `The decisions in ${path} are outside the test home folder ${testHome}. Only a release build may use them.`,
  );
}

function cannotBeUsed(file: string, error: unknown): Failure {
  return new Failure(`${file} cannot be used (${errorCode(error)}).`);
}

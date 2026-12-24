import { readFile, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { errorCode, Failure } from "../failure.ts";
import { IS_RELEASE } from "../release.ts";
import { defaultFolder } from "./home.ts";
import { fold, followLinks, resolveAllowed } from "./real-home.ts";

export const DECISIONS_FILE = "prjsync-decisions.md";

export class DecisionsFolder {
  readonly folder: string;
  readonly file: string;

  private constructor(folder: string) {
    this.folder = folder;
    this.file = join(folder, DECISIONS_FILE);
  }

  static async open(named: string): Promise<DecisionsFolder> {
    if (!isAbsolute(named))
      throw new Failure("The decisions folder must be an absolute path.");
    const folder = await resolveForThisBuild(named);
    const found = await stat(folder).catch(() => undefined);
    if (!found?.isDirectory())
      throw new Failure(
        `The decisions folder ${named} is not there. Make it, or name another one with \`prjsync config --decisions-folder <folder>\`.`,
      );
    return new DecisionsFolder(folder);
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

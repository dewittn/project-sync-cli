import { readlink, realpath, stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { errorCode, Failure } from "../failure.ts";
import { IS_RELEASE } from "../release.ts";
import { HOME_FILES } from "./files.ts";

const REAL_FOLDER = ".prjsync";

export const REAL_HOME = join(homedir(), REAL_FOLDER);

export async function resolveAllowed(path: string): Promise<string> {
  const target = await followLinks(path);
  if (IS_RELEASE || !(await isInRealHome(target))) return target;
  throw new Failure(
    `${path} leads to the real prjsync folder. Only a release build may use it.`,
  );
}

async function isInRealHome(target: string): Promise<boolean> {
  const folded = fold(target);
  if (folded.split(sep).includes(REAL_FOLDER)) return true;
  for (const home of new Set([homedir(), userInfo().homedir])) {
    const real = fold(await followLinks(join(home, REAL_FOLDER)));
    if (folded === real || folded.startsWith(real + sep)) return true;
    for (const name of HOME_FILES)
      if (await isSameFile(target, join(home, REAL_FOLDER, name))) return true;
  }
  return false;
}

async function isSameFile(target: string, real: string): Promise<boolean> {
  if (fold(target) === fold(await followLinks(real))) return true;
  const [one, other] = await Promise.all([statIfAny(target), statIfAny(real)]);
  return !!one && !!other && one.ino === other.ino && one.dev === other.dev;
}

async function statIfAny(path: string) {
  return stat(path).catch(() => undefined);
}

export function fold(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

export async function followLinks(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (errorCode(error) !== "ENOENT")
      throw new Failure(`${path} cannot be used (${errorCode(error)}).`);
  }
  if (dirname(path) === path) return path;
  const parent = await followLinks(dirname(path));
  const link = await readlink(join(parent, basename(path))).catch(() => null);
  if (link === null) return join(parent, basename(path));
  return followLinks(resolve(parent, link));
}

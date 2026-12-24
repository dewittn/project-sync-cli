import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { DEV_DATA } from "./paths.ts";

export async function withScratchDir<T>(
  work: (dir: string) => Promise<T>,
): Promise<T> {
  await mkdir(DEV_DATA, { recursive: true });
  const dir = await mkdtemp(join(DEV_DATA, "test-"));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true });
  }
}

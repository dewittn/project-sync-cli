import { expect, test } from "bun:test";
import { join } from "node:path";
import { REPO_ROOT } from "../paths.ts";

const DATABASE = /sqlite|\.thingsdatabase|group containers|culturedcode/i;
const REAL_SERVER = /thingscli/i;
const START = "src/things/server.ts";
const NAMES_IT_ON_PURPOSE = [
  "dev/lint/doors.test.ts",
  "dev/lint/things-access.test.ts",
];

async function filesThatHold(pattern: RegExp): Promise<string[]> {
  const found: string[] = [];
  for await (const file of new Bun.Glob("{src,dev,lint}/**/*").scan(
    REPO_ROOT,
  )) {
    if (NAMES_IT_ON_PURPOSE.includes(file)) continue;
    if (pattern.test(await Bun.file(join(REPO_ROOT, file)).text()))
      found.push(file);
  }
  return found.toSorted();
}

test("no code names the Things database file or opens a database", async () => {
  expect(await filesThatHold(DATABASE)).toEqual([]);
});

test("only one file names the program of the real Things", async () => {
  expect(await filesThatHold(REAL_SERVER)).toEqual([START]);
});

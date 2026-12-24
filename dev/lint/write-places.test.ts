import { expect, test } from "bun:test";
import { join } from "node:path";
import { REPO_ROOT } from "../paths.ts";

async function countIn(pattern: RegExp): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for await (const file of new Bun.Glob("src/**/*.ts").scan(REPO_ROOT)) {
    if (file.endsWith(".test.ts")) continue;
    const text = await Bun.file(join(REPO_ROOT, file)).text();
    const count = text.match(pattern)?.length ?? 0;
    if (count) counts[file] = count;
  }
  return counts;
}

test("every change to Things goes through one call", async () => {
  expect(await countIn(/callTool\("CreateOrUpdateItems"/g)).toEqual({
    "src/things/project-writer.ts": 1,
  });
  expect(await countIn(/callTool\((?!"FindItems")/g)).toEqual({
    "src/things/mcp-session.ts": 1,
    "src/things/project-writer.ts": 1,
  });
});

test("every change to NocoDB goes through one method", async () => {
  expect(await countIn(/"(POST|PUT|PATCH|DELETE)"/g)).toEqual({
    "src/nocodb/table.ts": 4,
  });
  expect(await countIn(/#write[<(](?!")/g)).toEqual({
    "src/nocodb/table.ts": 1,
  });
});

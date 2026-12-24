import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { withScratchDir } from "../scratch-dir.ts";
import { readConnection, toConnection, writeConnection } from "./connection.ts";

test("the connection file reads back the same, for its owner only", async () => {
  const login = { email: "a@b.invalid", password: "Aa1!x" };
  const access = {
    baseId: "base",
    tableId: "table",
    token: "token",
    mcpId: "mcp",
    mcpToken: "mcp-token",
  };
  const connection = toConnection("http://127.0.0.1:1", login, access);
  await withScratchDir(async (dir) => {
    const file = join(dir, "env.sh");
    await writeConnection(file, connection);
    expect(await readConnection(file)).toEqual(connection);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });
});

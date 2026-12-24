import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { LocalAccess, Login } from "./local-nocodb.ts";

const OWNER_ONLY = 0o600;

export type Connection = Record<
  | "PRJSYNC_LOCAL_URL"
  | "PRJSYNC_LOCAL_EMAIL"
  | "PRJSYNC_LOCAL_PASSWORD"
  | "PRJSYNC_LOCAL_BASE_ID"
  | "PRJSYNC_LOCAL_TABLE_ID"
  | "PRJSYNC_LOCAL_TOKEN"
  | "PRJSYNC_LOCAL_MCP_ID"
  | "PRJSYNC_LOCAL_MCP_TOKEN",
  string
>;

export function toConnection(
  url: string,
  login: Login,
  access: LocalAccess,
): Connection {
  return {
    PRJSYNC_LOCAL_URL: url,
    PRJSYNC_LOCAL_EMAIL: login.email,
    PRJSYNC_LOCAL_PASSWORD: login.password,
    PRJSYNC_LOCAL_BASE_ID: access.baseId,
    PRJSYNC_LOCAL_TABLE_ID: access.tableId,
    PRJSYNC_LOCAL_TOKEN: access.token,
    PRJSYNC_LOCAL_MCP_ID: access.mcpId,
    PRJSYNC_LOCAL_MCP_TOKEN: access.mcpToken,
  };
}

export async function deleteConnection(file: string): Promise<void> {
  await rm(file, { force: true });
}

export async function writeConnection(
  file: string,
  connection: Connection,
): Promise<void> {
  const lines = Object.entries(connection).map(
    ([name, value]) => `export ${name}='${value}'\n`,
  );
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, lines.join(""), { mode: OWNER_ONLY });
}

export async function readConnection(file: string): Promise<Connection> {
  const lines = (await readFile(file, "utf8")).matchAll(
    /^export (\w+)='(.*)'$/gm,
  );
  return Object.fromEntries(
    [...lines].map(([, name, value]) => [name, value]),
  ) as Connection;
}

import { McpSession } from "./mcp-session.ts";

const REAL_THINGS_COMMAND = [
  "/Applications/Things3.app/Contents/MacOS/thingscli",
  "mcp",
];
const ALLOWED_TOOLS = ["FindItems"] as const;

export type ThingsItem = {
  type: string;
  id: string;
  attributes: Record<string, unknown>;
};

export type FindItemsFilter = {
  types?: string[];
  status?: string[];
  ids?: string[];
};

export function openFindItemsSession(command: string[]): Promise<McpSession> {
  return McpSession.open({ command, allowedTools: ALLOWED_TOOLS });
}

export function openRealThings(): Promise<McpSession> {
  return openFindItemsSession(REAL_THINGS_COMMAND);
}

export async function findAllItems(
  session: McpSession,
  filter: FindItemsFilter,
): Promise<ThingsItem[]> {
  const found: ThingsItem[] = [];
  const seenCursors = new Set<string>();
  let page = await session.callTool("FindItems", filter);
  while (true) {
    if (!Array.isArray(page.items))
      throw new Error('An answer to FindItems lacks "items".');
    found.push(...(page.items as ThingsItem[]));
    if (page.nextCursor === undefined) return found;
    const cursor = String(page.nextCursor);
    if (seenCursors.has(cursor))
      throw new Error('FindItems gave the same "nextCursor" twice.');
    seenCursors.add(cursor);
    page = await session.callTool("FindItems", { cursor });
  }
}

import { expect, test } from "bun:test";
import { openFindItemsSession } from "./find-items-client.ts";
import { McpSession } from "./mcp-session.ts";
import { withFakeThings } from "./test-support.ts";

const HANDSHAKE =
  '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18"}}';

function openScript(script: string, timeoutMs?: number): Promise<McpSession> {
  return McpSession.open({
    command: ["sh", "-c", script],
    allowedTools: ["FindItems"],
    timeoutMs,
  });
}

test("any tool but FindItems is refused before anything is sent", async () => {
  await withFakeThings({}, async ({ command, sentText }) => {
    const session = await openFindItemsSession(command);
    await session.callTool("FindItems", { types: ["area"] });
    const sentBefore = await sentText();
    for (const tool of [
      "CreateOrUpdateItems",
      "DeleteItems",
      "GetListContents",
      "finditems",
    ]) {
      await expect(session.callTool(tool, {})).rejects.toThrow(
        `The tool ${tool} is not allowed`,
      );
    }
    await session.callTool("FindItems", { types: ["tag"] });
    const sentAfter = (await sentText())
      .slice(sentBefore.length)
      .trim()
      .split("\n");
    await session.close();
    expect(sentAfter.map((line) => JSON.parse(line).params)).toEqual([
      { name: "FindItems", arguments: { types: ["tag"] } },
    ]);
  });
});

test("a server that cannot be started is an error", async () => {
  await expect(
    openFindItemsSession(["/nowhere/thingscli", "mcp"]),
  ).rejects.toThrow("/nowhere/thingscli");
});

test("a server that stops is an error with its reason", async () => {
  await expect(openScript("echo switched off >&2; exit 1")).rejects.toThrow(
    "The server stopped. switched off",
  );
});

test("a server that does not answer is an error", async () => {
  await expect(openScript("exec sleep 5", 100)).rejects.toThrow(
    "No answer to initialize within 100 ms",
  );
});

test("another protocol version is an error", async () => {
  await expect(
    openScript(
      `read line; echo '${HANDSHAKE.replace("2025-06-18", "1999-01-01")}'; read line`,
    ),
  ).rejects.toThrow("protocolVersion 1999-01-01");
});

test.each([
  ['{"content":[{"type":"text","text":"{\\"items\\":[]}"}]}', undefined],
  ["{}", 'lacks "structuredContent"'],
  ['{"content":[{"type":"text","text":"oops"}]}', "as JSON"],
])("reads the answer %s", async (result, message) => {
  const answer = `{"jsonrpc":"2.0","id":2,"result":${result}}`;
  const session = await openScript(
    `read line; printf '%s\\n' '${HANDSHAKE}'; read line; read line; printf '%s\\n' '${answer}'; read line`,
  );
  const call = session.callTool("FindItems", {});
  if (message) await expect(call).rejects.toThrow(message);
  if (!message) expect(await call).toEqual({ items: [] });
  await session.close();
});

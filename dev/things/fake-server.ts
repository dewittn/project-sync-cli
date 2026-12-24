import { appendFile } from "node:fs/promises";
import { buildFakeThingsData, type FakeThingsData } from "./fake-data.ts";
import { RefusedCall } from "./fake-refusal.ts";
import { FakeTools } from "./fake-tools.ts";

const DEFAULT_PAGE_SIZE = 50;
const PROTOCOL_VERSION = "2025-06-18";
const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  unknownMethod: -32601,
  unknownTool: -32602,
  internal: -32603,
};

type Request = {
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
};
type ToolHandler = (args: Record<string, unknown>) => object | Promise<object>;

class RpcError extends Error {
  code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

const [dataFile, pageSizeText, receivedFile] = process.argv.slice(2);
if (!dataFile) {
  console.error(
    "Usage: bun dev/things/fake-server.ts <data-file> [page-size] [received-file]",
  );
  process.exit(2);
}
const pageSize = Number(pageSizeText ?? DEFAULT_PAGE_SIZE);
if (!Number.isInteger(pageSize) || pageSize < 1) {
  console.error(
    `The page size must be a whole number above 0, not ${pageSizeText}.`,
  );
  process.exit(2);
}

const startData = await loadData(dataFile);
const tools = new FakeTools(startData, pageSize, saveData);
const TOOL_HANDLERS: Record<string, ToolHandler> = {
  FindItems: (args) => tools.findItems(args),
  CreateOrUpdateItems: (args) => tools.createOrUpdateItems(args),
};
let isInitialized = false;

for await (const line of console) {
  if (receivedFile) await appendFile(receivedFile, `${line}\n`);
  if (line.trim() !== "") await answer(line);
}

async function loadData(file: string): Promise<FakeThingsData> {
  const saved = Bun.file(file);
  if (!(await saved.exists())) return buildFakeThingsData();
  return (await saved.json()) as FakeThingsData;
}

async function saveData(data: FakeThingsData): Promise<void> {
  await Bun.write(dataFile!, `${JSON.stringify(data, null, 2)}\n`);
}

async function answer(line: string): Promise<void> {
  const request = parseRequest(line);
  if (!request)
    return reply({
      id: null,
      error: { code: RPC_ERRORS.parse, message: "Parse error" },
    });
  if (request.id === undefined) return;
  try {
    const result = await handle(request);
    if (isCallTo(startData.faults?.silentOn, request)) return;
    if (isCallTo(startData.faults?.failsAfter, request))
      throw new RpcError(RPC_ERRORS.internal, "Internal error");
    reply({ id: request.id, result });
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    reply({
      id: request.id,
      error: { code: error.code, message: error.message },
    });
  }
}

function isCallTo(
  tool: string | undefined,
  { method, params }: Request,
): boolean {
  return tool !== undefined && method === "tools/call" && params?.name === tool;
}

function parseRequest(line: string): Request | undefined {
  try {
    return JSON.parse(line) as Request;
  } catch {
    return undefined;
  }
}

function reply(message: object): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

async function handle({ method, params = {} }: Request): Promise<object> {
  if (method === "initialize") return initialize();
  if (!isInitialized)
    throw new RpcError(
      RPC_ERRORS.invalidRequest,
      "The session is not initialized.",
    );
  if (method === "ping") return {};
  if (method === "tools/list")
    return { tools: Object.keys(TOOL_HANDLERS).map(describeTool) };
  if (method === "tools/call")
    return callTool(
      String(params.name),
      (params.arguments ?? {}) as Record<string, unknown>,
    );
  throw new RpcError(RPC_ERRORS.unknownMethod, `Method not found: ${method}`);
}

function initialize(): object {
  isInitialized = true;
  return {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: { tools: { listChanged: true } },
    serverInfo: { name: "Things", version: "3.26" },
    instructions:
      "A fake Things server for tests. It holds invented projects only.",
  };
}

function describeTool(name: string): object {
  return {
    name,
    description: `The fake version of ${name}.`,
    inputSchema: { type: "object" },
  };
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
): Promise<object> {
  if (!Object.hasOwn(TOOL_HANDLERS, name))
    throw new RpcError(RPC_ERRORS.unknownTool, `Unknown tool: ${name}`);
  try {
    const structuredContent = await TOOL_HANDLERS[name]!(args);
    return {
      content: [{ type: "text", text: JSON.stringify(structuredContent) }],
      structuredContent,
    };
  } catch (error) {
    if (!(error instanceof RefusedCall)) throw error;
    return { content: [{ type: "text", text: error.message }], isError: true };
  }
}

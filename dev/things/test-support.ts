import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ThingsItem } from "../../src/things/items.ts";
import { McpSession } from "../../src/things/mcp-session.ts";
import type { FakeServer } from "../../src/things/server.ts";
import { Things } from "../../src/things/things.ts";
import { THINGS_CASES } from "../scenarios/scenarios.ts";
import { withScratchDir } from "../scratch-dir.ts";
import {
  buildFakeThingsData,
  type FakeThingsData,
  type Faults,
} from "./fake-data.ts";

const SHORT_DELAYS_MS = [0, 5, 10];
const HANDSHAKE =
  '{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":"2025-06-18"}}';

type FakeOptions = {
  pageSize?: number;
  faults?: Faults;
  change?: (data: FakeThingsData) => void;
  timeoutMs?: number;
  isTrial?: boolean;
};

type Files = {
  fake: FakeServer;
  received: () => Promise<Record<string, unknown>[]>;
  items: () => Promise<ThingsItem[]>;
};

export type FakeThings = Omit<Files, "fake"> & { things: Things };

export async function withFakeServer(
  options: FakeOptions,
  work: (fake: { session: McpSession }) => Promise<void>,
): Promise<void> {
  await withFakeFiles(options, async ({ fake }) => {
    const session = await McpSession.open({
      fake: { ...fake, skipsCheck: true },
    });
    try {
      await work({ session });
    } finally {
      await session.close();
    }
  });
}

export async function withFakeThings(
  options: FakeOptions,
  work: (fake: FakeThings) => Promise<void>,
): Promise<void> {
  const { timeoutMs, isTrial = false } = options;
  await withFakeFiles(options, async ({ fake, ...files }) => {
    const things = await Things.open({
      isTrial,
      fake,
      timeoutMs,
      retryDelaysMs: SHORT_DELAYS_MS,
    });
    try {
      await work({ things, ...files });
    } finally {
      await things.close();
    }
  });
}

export async function withFakeFiles(
  { pageSize = 50, faults, change }: FakeOptions,
  work: (files: Files) => Promise<void>,
): Promise<void> {
  await withScratchDir(async (dir) => {
    const dataFile = join(dir, "things.json");
    const receivedFile = join(dir, "received.jsonl");
    const data = { ...buildFakeThingsData(), faults };
    change?.(data);
    await Bun.write(dataFile, JSON.stringify(data));
    await work({
      fake: {
        script: "fake-server.ts",
        args: [dataFile, String(pageSize), receivedFile],
      },
      received: () => receivedCalls(receivedFile),
      items: async () =>
        ((await Bun.file(dataFile).json()) as FakeThingsData).items,
    });
  });
}

export function scriptedServer(...answers: string[]): FakeServer {
  return { script: "scripted-server.ts", args: answers };
}

export function answeringServer(...results: unknown[]): FakeServer {
  return scriptedServer(
    HANDSHAKE,
    ...results.map(
      (result) => `{"jsonrpc":"2.0","id":0,"result":${JSON.stringify(result)}}`,
    ),
  );
}

export function itemOfCase(data: FakeThingsData, name: string): ThingsItem {
  const { project } = THINGS_CASES.find((entry) => entry.name === name)!;
  return data.items.find(({ id }) => id === project.id)!;
}

async function receivedCalls(file: string): Promise<Record<string, unknown>[]> {
  return (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter(({ method }) => method === "tools/call")
    .map(({ params }) => params as Record<string, unknown>);
}

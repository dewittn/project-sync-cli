import { afterEach, expect, test } from "bun:test";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withScratchDir } from "../../dev/scratch-dir.ts";
import {
  answeringServer,
  scriptedServer,
  withFakeFiles,
} from "../../dev/things/test-support.ts";
import { ThingsError } from "./errors.ts";
import { McpSession } from "./mcp-session.ts";
import { type FakeServer, startServer } from "./server.ts";
import { Things } from "./things.ts";

const EMPTY = { structuredContent: { items: [] } };
const bun = process.execPath;

afterEach(() => {
  process.execPath = bun;
});

async function callOnce(fake: FakeServer, timeoutMs?: number) {
  const session = await McpSession.open({ fake, timeoutMs });
  try {
    return await session.callTool("FindItems", {});
  } finally {
    await session.close();
  }
}

test("a missing server is named, with what is needed", async () => {
  process.execPath = "/nowhere/program";
  await expect(Things.open({ isTrial: false })).rejects.toThrow(
    "The fake Things server is missing: there is no /nowhere/program. prjsync needs Things 3.26 or later",
  );
});

async function makeBrokenPrograms(dir: string) {
  const program = (name: string) => join(dir, name);
  const start = (await readFile(bun)).subarray(0, 20_000);
  await writeFile(program("EACCES"), "", { mode: 0o600 });
  await writeFile(program("ENOEXEC"), "garbage", { mode: 0o700 });
  await writeFile(program("EBADMACHO"), start, { mode: 0o700 });
  await symlink(program("ELOOP"), program("ELOOP"));
}

test.each([
  ["EACCES", "macOS did not allow it"],
  ["ENOEXEC", "damaged or incomplete. Let a Things update finish"],
  ["EBADMACHO", "damaged or incomplete. Let a Things update finish"],
  ["ELOOP", "Check that Things 3.26 or later opens"],
])(
  "a server that cannot be started for %s says what to do",
  async (code, advice) => {
    await withScratchDir(async (dir) => {
      await makeBrokenPrograms(dir);
      process.execPath = join(dir, code);
      const error = await Things.open({ isTrial: false }).catch(
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(ThingsError);
      expect(String(error)).toContain(`${join(dir, code)} (${code}). `);
      expect(String(error)).toContain(advice);
    });
  },
);

test("a start that macOS forbids says what to do", async () => {
  const forbidden = Object.assign(new Error("EPERM"), {
    code: "EPERM",
    syscall: "spawn",
    path: "/some/program",
  });
  Object.defineProperty(process, "execPath", {
    configurable: true,
    get: () => {
      throw forbidden;
    },
  });
  try {
    await expect(Things.open({ isTrial: false })).rejects.toThrow(
      "cannot be started: /some/program (EPERM). macOS did not allow it",
    );
  } finally {
    Object.defineProperty(process, "execPath", {
      configurable: true,
      writable: true,
      value: bun,
    });
  }
});

test("a server that stops at the start or later gives its reason", async () => {
  await expect(
    callOnce(scriptedServer("exit:AI connections are off")),
  ).rejects.toThrow("stopped (1). AI connections are off");
  const later = answeringServer();
  later.args.push("exit:gone");
  await expect(callOnce(later)).rejects.toThrow("stopped (1). gone");
});

test("a server that does not answer in time is an error", async () => {
  await expect(callOnce(scriptedServer(), 3_000)).rejects.toThrow(
    "did not answer initialize within 3000 ms",
  );
  await expect(callOnce(answeringServer(), 3_000)).rejects.toThrow(
    "did not answer FindItems within 3000 ms",
  );
});

test("another protocol version is an error", async () => {
  const fake = scriptedServer(
    '{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":"1999-01-01"}}',
  );
  await expect(callOnce(fake)).rejects.toThrow("protocolVersion 1999-01-01");
});

test.each<[unknown, string | undefined]>([
  [EMPTY, undefined],
  [{ content: [{ type: "text", text: '{"items":[]}' }] }, undefined],
  [{}, 'without the field "structuredContent"'],
  [{ content: [{ type: "text", text: "oops" }] }, "structuredContent"],
  [
    { isError: true, content: [{ type: "text", text: "switched off" }] },
    "refused FindItems: switched off",
  ],
  [{ isError: true }, "refused FindItems: no reason given"],
  [null, 'without the field "result"'],
])("reads the answer %j", async (result, message) => {
  const call = callOnce(answeringServer(result));
  if (message) return expect(call).rejects.toThrow(message);
  expect(await call).toEqual({ items: [] });
});

test("a line that is not a message, and an error message, are errors", async () => {
  await expect(callOnce(scriptedServer("Welcome!"))).rejects.toThrow(
    "a line that is not a message",
  );
  const refusal =
    '{"jsonrpc":"2.0","id":0,"error":{"code":-32603,"message":"not today"}}';
  await expect(callOnce(scriptedServer(refusal))).rejects.toThrow(
    "refused initialize: not today",
  );
});

test("a session that has ended sends nothing more", async () => {
  await withFakeFiles({}, async ({ fake }) => {
    const session = await McpSession.open({ fake });
    await session.close();
    await expect(session.callTool("FindItems", {})).rejects.toThrow("stopped");
  });
});

test("source starts only the two fake servers, whatever it is asked", () => {
  const real = {
    script: "/Applications/Things3.app",
    args: ["mcp"],
  } as unknown as FakeServer;
  expect(() => startServer(real)).toThrow("is not a fake Things server");
});

import { expect, test } from "bun:test";
import { appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { withScratchDir } from "../scratch-dir.ts";
import { CHANGED_FETCH, findDisallowedCode } from "./test-support.ts";

const SCRIPT = join(import.meta.dir, "read-definitions.ts");
const TABLE = {
  title: "Projects",
  columns: [{ title: "Name", uidt: "SingleLineText", pv: true }],
};
const PROCESS_BASICS = { PATH: process.env.PATH };

type Received = {
  method: string;
  path: string;
  token: string | null;
  body: string;
};

function serve(answer: () => Response) {
  const received: Received[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { method, url, headers } = request;
      received.push({
        method,
        path: new URL(url).pathname,
        token: headers.get("xc-token"),
        body: await request.text(),
      });
      return answer();
    },
  });
  return {
    received,
    url: `http://127.0.0.1:${server.port}`,
    [Symbol.dispose]: () => void server.stop(true),
  };
}

async function run(
  url: string,
  settings: Record<string, string> = {},
  target?: string,
) {
  return withScratchDir(async (dir) => {
    const file = target ?? join(dir, "definitions.json");
    const child = Bun.spawn([process.execPath, "--no-env-file", SCRIPT, file], {
      env: {
        ...PROCESS_BASICS,
        PRJSYNC_READ_URL: url,
        PRJSYNC_READ_TOKEN: "test-token",
        PRJSYNC_READ_TABLE_ID: "mtable",
        ...settings,
      },
      cwd: dir,
      stdout: "ignore",
      stderr: "pipe",
    });
    const errorText = await new Response(child.stderr).text();
    const exitCode = await child.exited;
    const saved =
      !target && (await Bun.file(file).exists())
        ? await Bun.file(file).json()
        : undefined;
    return { errorText, exitCode, saved };
  });
}

test("sends one GET without a body and saves the definitions", async () => {
  using server = serve(() => Response.json(TABLE));
  const { exitCode, saved } = await run(server.url);
  expect(exitCode).toBe(0);
  expect(server.received).toEqual([
    {
      method: "GET",
      path: "/api/v2/meta/tables/mtable",
      token: "test-token",
      body: "",
    },
  ]);
  expect(saved).toEqual({
    source: "NocoDB API",
    table: "Projects",
    fields: [{ title: "Name", type: "SingleLineText", isDisplayValue: true }],
  });
});

test.each([301, 302, 303, 307, 308])(
  "refuses a %i redirect to another host",
  async (status) => {
    using other = serve(() => Response.json(TABLE));
    using server = serve(
      () => new Response(null, { status, headers: { location: other.url } }),
    );
    const { errorText, exitCode, saved } = await run(server.url);
    expect(exitCode).toBe(1);
    expect(errorText).toContain("Redirects are refused");
    expect(saved).toBeUndefined();
    expect(server.received.map(({ method }) => method)).toEqual(["GET"]);
    expect(other.received).toBeEmpty();
  },
);

test.each([
  ["PRJSYNC_READ_URL", "", "PRJSYNC_READ_URL is not set"],
  ["PRJSYNC_READ_TOKEN", "", "PRJSYNC_READ_TOKEN is not set"],
  ["PRJSYNC_READ_TABLE_ID", "", "PRJSYNC_READ_TABLE_ID is not set"],
  [
    "PRJSYNC_READ_TABLE_ID",
    "../records",
    "only letters, digits and underscores",
  ],
])("sends nothing when %s is %p", async (name, value, message) => {
  using server = serve(() => Response.json(TABLE));
  const { errorText, exitCode } = await run(server.url, { [name]: value });
  expect(exitCode).toBe(1);
  expect(errorText).toContain(message);
  expect(server.received).toBeEmpty();
});

test.each(["s3://probe-bucket/definitions.json", "http://127.0.0.1:1/x"])(
  "writes to this disk only, so the target %s sends nothing",
  async (target) => {
    using bucket = serve(() => new Response(null));
    using server = serve(() => Response.json(TABLE));
    const settings = {
      S3_ENDPOINT: bucket.url,
      S3_ACCESS_KEY_ID: "dummy",
      S3_SECRET_ACCESS_KEY: "dummy",
    };
    const { exitCode, errorText } = await run(server.url, settings, target);
    expect(bucket.received).toBeEmpty();
    expect(server.received.map(({ method }) => method)).toEqual(["GET"]);
    expect(exitCode).toBe(1);
    expect(errorText).toContain("no such file or directory");
  },
);

test.each([
  "http://prjsync.invalid",
  "http://127.0.0.1.prjsync.invalid",
  "s3://bucket",
])("refuses to send the token to %s", async (address) => {
  const { errorText, exitCode } = await run(address);
  expect(exitCode).toBe(1);
  expect(errorText).toContain("must start with https://");
});

test("does not send the token through a proxy", async () => {
  using proxy = serve(() => Response.json(TABLE));
  using server = serve(() => Response.json(TABLE));
  const { exitCode } = await run(server.url, {
    HTTP_PROXY: proxy.url,
    http_proxy: proxy.url,
    HTTPS_PROXY: proxy.url,
  });
  expect(exitCode).toBe(0);
  expect(proxy.received).toBeEmpty();
  expect(server.received).toHaveLength(1);
});

test("stops at an HTTP error", async () => {
  using server = serve(() => new Response("no", { status: 401 }));
  const { errorText, exitCode, saved } = await run(server.url);
  expect(exitCode).toBe(1);
  expect(errorText).toContain("HTTP 401");
  expect(saved).toBeUndefined();
});

test("the script and all it imports pass the guard", async () => {
  expect(await findDisallowedCode(SCRIPT)).toEqual([]);
});

test.each([
  ["a bare import", 'import "./extra.ts";', "Bun"],
  ["a bare import in single quotes", "import './extra.ts';", "Bun"],
  ["a re-export", 'export { request } from "node:http";', "node:http"],
  ["a bare module import", 'import "node:net";', "node:net"],
  ["a renamed require", "export const load = require;", "require"],
  [
    "a computed import",
    "export const load = (a: string) => import(a);",
    "import(",
  ],
  ["another global", "export const send = () => Bun.s3;", "Bun"],
  [
    "another process member",
    "export const load = process.binding;",
    "process.binding",
  ],
  [
    "a second fetch",
    'export const send = () => fetch("https://x.invalid");',
    "fetch",
  ],
])("the guard catches %s", async (_, added, found) => {
  await withScriptCopy(async (script) => {
    await appendFile(script, `\n${added}\n`);
    expect((await findDisallowedCode(script)).join("\n")).toContain(found);
  });
});

test.each([
  ["spread options", 'method: "GET",', 'method: "GET", ...({} as object),'],
  ["another method", 'method: "GET"', 'method: "PUT"'],
  ["a body", 'method: "GET",', 'method: "GET", body: "x",'],
])("the guard catches a fetch call with %s", async (_, before, after) => {
  await withScriptCopy(async (script) => {
    const file = join(dirname(script), "get-table.ts");
    const source = await Bun.file(file).text();
    expect(source).toContain(before);
    await Bun.write(file, source.replace(before, after));
    expect(await findDisallowedCode(script)).toEqual([CHANGED_FETCH]);
  });
});

async function withScriptCopy(work: (script: string) => Promise<void>) {
  await withScratchDir(async (dir) => {
    const dev = dirname(import.meta.dir);
    for (const name of [
      "paths.ts",
      "definitions/definitions.ts",
      "production/get-table.ts",
      "production/read-definitions.ts",
    ])
      await Bun.write(join(dir, name), Bun.file(join(dev, name)));
    const extra = join(dir, "production/extra.ts");
    await Bun.write(extra, 'await Bun.write("s3://bucket/x", "x");\n');
    await work(join(dir, "production/read-definitions.ts"));
  });
}

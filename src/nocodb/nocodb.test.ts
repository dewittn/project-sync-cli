import { expect, spyOn, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { unusedAddress } from "../../dev/nocodb/test-nocodb.ts";
import { withScratchDir } from "../../dev/scratch-dir.ts";
import { Failure } from "../failure.ts";
import { NocoDb } from "./nocodb.ts";
import { type Outcome, RequestError, withoutRequest } from "./request-error.ts";
import { Table } from "./table.ts";
import { Token } from "./token.ts";

const TOKEN = "Zq8Lm3Xv7Tn2Rb5Wk9Yd4Hs6Pf1Gc0Je";
const PIECE = 4;

type Answer = (request: Request) => Response | Promise<Response>;

function serve(answer: Answer) {
  const received: Request[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      received.push(request);
      return answer(request);
    },
  });
  return {
    received,
    url: `http://127.0.0.1:${server.port}`,
    [Symbol.dispose]: () => void server.stop(true),
  };
}

function isAnything(answer: unknown): answer is unknown {
  return answer !== undefined;
}

function piecesOf(token: string): string[] {
  return Array.from({ length: token.length - PIECE + 1 }, (_, start) =>
    token.slice(start, start + PIECE),
  );
}

function expectNoToken(text: string): void {
  expect(piecesOf(TOKEN).filter((piece) => text.includes(piece))).toEqual([]);
}

async function errorFrom(url: string): Promise<RequestError> {
  const error = await new NocoDb(url, new Token(TOKEN))
    .send("PATCH", "/api/v2/tables/m1/records", {
      body: [{ Goal: "x" }],
      fields: ["Goal", "Area"],
      record: "7",
      isExpected: isAnything,
    })
    .catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(RequestError);
  return error as RequestError;
}

test.each([301, 302, 303, 307, 308])(
  "a %i redirect is refused, and the token goes nowhere else",
  async (status) => {
    using other = serve(() => Response.json({}));
    using server = serve(
      () =>
        new Response(null, {
          status,
          headers: { location: `${other.url}/?token=${TOKEN}` },
        }),
    );
    const error = await errorFrom(server.url);
    expect(error.message).toContain(
      `redirect, which is refused (HTTP ${status}`,
    );
    expect(server.received).toHaveLength(1);
    expect(other.received).toBeEmpty();
    expectNoToken(Bun.inspect(error) + JSON.stringify(error));
  },
);

test.each([
  [
    "JSON",
    401,
    JSON.stringify({ error: TOKEN, message: `Bad token ${TOKEN}` }),
  ],
  [
    "part of it",
    400,
    JSON.stringify({ msg: `Bad token ${TOKEN.slice(3, 9)}…` }),
  ],
  ["plain text", 500, `Header xc-token: ${TOKEN}`],
  ["an answer that is not JSON", 200, `<p>${TOKEN}</p>`],
])(
  "an error holds no part of a token that is echoed as %s",
  async (_, status, text) => {
    using server = serve(
      () => new Response(text, { status, headers: { "x-echo": TOKEN } }),
    );
    const error = await errorFrom(server.url);
    expect(error.details).toMatchObject({
      method: "PATCH",
      url: `${server.url}/api/v2/tables/m1/records`,
      status,
      record: "7",
    });
    expectNoToken(
      Bun.inspect(error, { depth: 9 }) +
        JSON.stringify(error.details) +
        error.stack,
    );
  },
);

test("an answer that succeeds but repeats the token is not used", async () => {
  const definition = { title: TOKEN, columns: [{ title: "Id", pk: true }] };
  using server = serve(() => Response.json(definition));
  const error = await errorFrom(server.url);
  expect(error.message).toContain("the answer repeats the token");
  expectNoToken(Bun.inspect(error) + JSON.stringify(error.details));
});

test.each([
  [
    "the whole token, escaped",
    `{"title":"\\u005a${TOKEN.slice(1)}","columns":[]}`,
  ],
  [
    "a piece of it in the title",
    JSON.stringify({ title: `T ${TOKEN.slice(0, 8)}`, columns: [] }),
  ],
  [
    "a piece of it in a field name",
    JSON.stringify({
      title: "Projects",
      columns: [{ title: "Id", pk: true }, { title: TOKEN.slice(-PIECE) }],
    }),
  ],
])("a definition with %s is not used", async (_, text) => {
  using server = serve(() => new Response(text));
  const nocodb = new NocoDb(server.url, new Token(TOKEN));
  const error = await Table.open(nocodb, "m1").catch((reason: Error) => reason);
  expect((error as Error).message).toContain("the token");
  if (text.includes('columns":[{'))
    expect((error as Error).message).toContain(
      "can be chance. Make a new token in NocoDB and save it with `prjsync config --set`",
    );
  expectNoToken(Bun.inspect(error, { depth: 9 }));
});

test("an unknown error code is kept, unless it could show the token", async () => {
  const codeFor = async (code: string) => {
    using server = serve(() => Response.json({ error: code }, { status: 422 }));
    return (await errorFrom(server.url)).outcome.code;
  };
  expect(await codeFor("ERR_NEW_KIND")).toBe("ERR_NEW_KIND");
  for (const code of ["Not a code", `ERR_${TOKEN}`, "x".repeat(200)])
    expect(await codeFor(code)).toBe("one that is not shown");
  const letters = new Token("QWXZABCD");
  using server = serve(() =>
    Response.json({ error: "ERR_QWXZ" }, { status: 422 }),
  );
  const error = await new NocoDb(server.url, letters)
    .send("GET", "/x", { isExpected: isAnything })
    .catch((reason: RequestError) => reason);
  expect(Bun.inspect(error)).not.toContain("QWXZ");
});

test("a request without an answer is given up after 30 seconds", async () => {
  const wait = AbortSignal.timeout.bind(AbortSignal);
  const timeout = spyOn(AbortSignal, "timeout").mockImplementation(() =>
    wait(20),
  );
  using server = serve(() => Bun.sleep(2_000).then(() => Response.json({})));
  try {
    const error = await errorFrom(server.url);
    expect(error.message).toContain("no answer within 30 seconds");
    expect(error.details.written).toBe("maybe");
    expect(timeout.mock.calls).toEqual([[30_000]]);
  } finally {
    timeout.mockRestore();
  }
});

test("an error keeps what helps to find the cause", async () => {
  const body = {
    error: "ERR_INVALID_VALUE_FOR_FIELD",
    message: "Invalid value for 'Area'",
  };
  using server = serve(() => Response.json(body, { status: 422 }));
  const error = await errorFrom(server.url);
  expect(error.outcome).toMatchObject({
    code: "ERR_INVALID_VALUE_FOR_FIELD",
    fieldsNamed: ["Area"],
  });
  expect(error.message).toEndWith(
    '(HTTP 422, error code: ERR_INVALID_VALUE_FOR_FIELD, about "Area"). This was not written.',
  );
});

test("neither a proxy nor Bun's request printing gets the token", async () => {
  using proxy = serve(() => Response.json({}));
  using server = serve(() => Response.json({}));
  await withScratchDir(async (dir) => {
    const script = join(dir, "send.ts");
    await writeFile(
      script,
      `import { NocoDb } from ${JSON.stringify(join(import.meta.dir, "nocodb.ts"))};
import { Token } from ${JSON.stringify(join(import.meta.dir, "token.ts"))};
await new NocoDb(process.argv[2]!, new Token(process.argv[3]!)).send("GET", "/x", { isExpected: () => true });`,
    );
    const child = Bun.spawn([process.execPath, script, server.url, TOKEN], {
      env: {
        PATH: process.env.PATH,
        HTTP_PROXY: proxy.url,
        http_proxy: proxy.url,
        BUN_CONFIG_VERBOSE_FETCH: "curl",
      },
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const shown = [
      await new Response(child.stdout).text(),
      await new Response(child.stderr).text(),
    ].join("");
    expect(await child.exited).toBe(0);
    expect(shown).toBe("");
  });
  expect(proxy.received).toBeEmpty();
  expect(server.received).toHaveLength(1);
});

test("a token shows nothing of itself when it is printed", () => {
  const token = new Token(TOKEN);
  expectNoToken(
    Bun.inspect({ token }) + JSON.stringify({ token }) + String(token),
  );
});

test.each(["", "with space", "with\nbreak", "é"])(
  "a token that no header can carry is refused: %p",
  (value) => {
    expect(() => new Token(value)).toThrow(
      "The NocoDB token is empty or holds",
    );
  },
);

test.each([
  "nocodb.example",
  "ftp://127.0.0.1",
  "http://user:password@127.0.0.1",
  "http://127.0.0.1/?token=abc",
  "http://127.0.0.1/#abc",
])("the address %s is refused without repeating it", (address) => {
  const open = () => new NocoDb(address, new Token(TOKEN));
  expect(open).toThrow("must look like https://host");
  expect(open).not.toThrow(address);
});

const COLUMNS = [{ title: "Key", pk: true }, { title: "Goal" }];

test.each([
  ["no columns", { title: "Projects" }, "not what this request should get"],
  [
    "no primary key",
    { title: "Projects", columns: [{ title: "Goal" }] },
    'table "Projects" has no primary key',
  ],
])("a definition with %s is refused", async (_, definition, message) => {
  using server = serve(() => Response.json(definition));
  const nocodb = new NocoDb(server.url, new Token(TOKEN));
  await expect(Table.open(nocodb, "m1")).rejects.toThrow(message);
});

test("a table ID that would change the path is refused before a request", async () => {
  using server = serve(() => Response.json({}));
  const nocodb = new NocoDb(server.url, new Token(TOKEN));
  await expect(Table.open(nocodb, "../bases")).rejects.toThrow("only letters");
  expect(server.received).toBeEmpty();
});

test("the primary key is the one the definition names", async () => {
  const sent: unknown[] = [];
  using server = serve(async (request) => {
    if (request.method === "GET")
      return Response.json({ title: "Projects", columns: COLUMNS });
    sent.push(await request.json());
    return Response.json([{ Key: 4 }]);
  });
  const nocodb = new NocoDb(server.url, new Token(TOKEN));
  const table = await Table.open(nocodb, "m1");
  await table.update(4, { Goal: "x" });
  expect(sent).toEqual([[{ Goal: "x", Key: 4 }]]);
  expect(() => table.idOf({ Id: 4 })).toThrow('without its primary key "Key"');
});

test.each([
  ["no list", {}],
  [
    "an empty page that is not the last",
    { list: [], pageInfo: { isLastPage: false } },
  ],
])("a read that gets %s stops instead of returning less", async (_, page) => {
  using server = serve((request) =>
    Response.json(
      request.url.includes("/meta/")
        ? { title: "Projects", columns: COLUMNS }
        : page,
    ),
  );
  const nocodb = new NocoDb(server.url, new Token(TOKEN));
  const table = await Table.open(nocodb, "m1");
  await expect(table.readAll()).rejects.toThrow(
    "not what this request should get",
  );
});

type Step = Response | "drop";

async function openWith(answers: Partial<Record<string, Step>>) {
  const connections = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", (data) => void reply(socket, data.toString()));
  });
  const reply = async (socket: Socket, text: string) => {
    const [method = "", path = ""] = text.split(" ");
    const answer = path.includes("/meta/")
      ? Response.json({ title: "Projects", columns: COLUMNS })
      : answers[method];
    if (!(answer instanceof Response)) return socket.destroy();
    const body = await answer.clone().text();
    return socket.end(
      `HTTP/1.1 ${answer.status} X\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`,
    );
  };
  await new Promise<void>((done) => {
    connections.listen(0, "127.0.0.1", done);
  });
  const { port } = connections.address() as AddressInfo;
  const nocodb = new NocoDb(`http://127.0.0.1:${port}`, new Token(TOKEN));
  return {
    table: await Table.open(nocodb, "m1"),
    [Symbol.dispose]: () => void connections.close(),
  };
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

test.each<[string, Partial<Record<string, Step>>, string, string]>([
  ["a refusal", { POST: json({}, 400) }, "no", "This was not written"],
  [
    "a server error",
    { POST: json({}, 500) },
    "maybe",
    "It may have been written",
  ],
  [
    "a dropped connection",
    { POST: "drop" },
    "maybe",
    "It may have been written",
  ],
  [
    "no JSON",
    { POST: new Response("<p>") },
    "maybe",
    "It may have been written",
  ],
  ["no key", { POST: json({}) }, "maybe", "It may have been written"],
  [
    "a timeout answer",
    { POST: json({}, 408) },
    "maybe",
    "It may have been written",
  ],
  [
    "a key with a piece of the token",
    { POST: json({ Key: TOKEN.slice(0, 6) }) },
    "maybe",
    "It may have been written",
  ],
  ["a redirect", { POST: json({}, 303) }, "maybe", "It may have been written"],
  [
    "a read-back that is refused",
    { POST: json({ Key: 12 }), GET: json({}, 503) },
    "yes",
    "Record 12 was created, but reading it back failed",
  ],
  [
    "a read-back without the key",
    { POST: json({ Key: 12 }), GET: json({ Goal: "x" }) },
    "yes",
    "Record 12 was created, but reading it back failed",
  ],
  [
    "a read-back of another record",
    { POST: json({ Key: 12 }), GET: json({ Key: 13 }) },
    "yes",
    "Record 12 was created, but reading it back failed",
  ],
])(
  "a create that meets %s says whether it was written",
  async (_, answers, written, message) => {
    using server = await openWith(answers);
    const error = await server.table
      .create({ Goal: "x" })
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RequestError);
    const { details, message: shown } = error as RequestError;
    expect(shown).toContain(message);
    expect(details).toMatchObject({
      written,
      method: written === "yes" ? "GET" : "POST",
    });
    expect(details.record).toBe(written === "yes" ? "12" : undefined);
  },
);

test.each([
  ["an error body", { error: "ERR_X" }],
  ["an empty list", []],
  ["another key", [{ Key: 5 }]],
  ["two records", [{ Key: 4 }, { Key: 5 }]],
])(
  "an update that is answered with %s is not taken as done",
  async (_, body) => {
    using server = await openWith({ PATCH: json(body) });
    const error = await server.table
      .update(4, { Goal: "x" })
      .catch((reason: unknown) => reason);
    expect((error as RequestError).details).toMatchObject({
      written: "maybe",
      record: "4",
      status: 200,
    });
  },
);

test("an update may give the key as text", async () => {
  using server = await openWith({ PATCH: json([{ Key: "4" }]) });
  await server.table.update(4, { Goal: "x" });
});

test("a write to a host that is not found was not written", async () => {
  const notFound = Object.assign(new Error(TOKEN), { code: "ENOTFOUND" });
  const fetching = spyOn(globalThis, "fetch").mockRejectedValue(notFound);
  try {
    const error = await errorFrom("http://127.0.0.1:1");
    expect(error.details.written).toBe("no");
    expect(error.message).toContain("ENOTFOUND");
  } finally {
    fetching.mockRestore();
  }
});

test("a write with a field that the table lacks was not written", async () => {
  using server = await openWith({});
  for (const work of [
    () => server.table.create({ Gone: "x" }),
    () => server.table.update(4, { Gone: "x" }),
  ]) {
    const error = await work().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Failure);
    expect((error as Failure).details).toMatchObject({ written: "no" });
    expect((error as Failure).message).toEndWith("This was not written.");
  }
});

test("a write to an address where nothing listens was not written", async () => {
  const error = await errorFrom(await unusedAddress());
  expect(error.details.written).toBe("no");
});

test("a message can be shown without its request", () => {
  const request = { method: "PATCH", url: "http://127.0.0.1:1/api/records" };
  const shown = (outcome: Outcome) =>
    withoutRequest(new RequestError(request, outcome).message);
  expect(
    shown({ problem: "NocoDB refused it", status: 400, written: "no" }),
  ).toBe("NocoDB refused it (HTTP 400). This was not written.");
  expect(
    shown({ problem: "no answer within 30 seconds", written: "maybe" }),
  ).toBe(
    "NocoDB: no answer within 30 seconds. It may have been written all the same.",
  );
  expect(withoutRequest("The note has changed.")).toBe("The note has changed.");
});

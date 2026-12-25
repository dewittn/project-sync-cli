import type { FieldDefinition } from "../definitions/definitions.ts";
import { readConnection } from "../mirror/connection.ts";
import { LocalNocoDb } from "../mirror/local-nocodb.ts";
import { CONNECTION_FILE } from "../paths.ts";
import { listedRecords } from "../scenarios/scenarios.ts";
import { openFakeNocoDb } from "./fake-nocodb.ts";

const FAKE_TOKEN = "Fk7Qz2Xw9Rt4Lp6Vb3Nm8Hs5Jd1Gc0Yk";
const FAKE_TABLE_ID = "mfaketable000001";
const SEEDED_RECORDS = 200;

const FIELDS: FieldDefinition[] = [
  { title: "Project Name", type: "SingleLineText", isDisplayValue: true },
  { title: "Goal", type: "LongText" },
  {
    title: "Area",
    type: "MultiSelect",
    options: [{ title: "Personal" }, { title: "Authoring" }],
  },
  {
    title: "Status",
    type: "SingleSelect",
    options: [
      { title: "Potential Projects" },
      { title: "Backlog" },
      { title: "On Deck" },
    ],
  },
  { title: "Things UUID", type: "SingleLineText" },
];

const answers = new Map<string, Answer>();
let opened = 0;
let sharedServer: ReturnType<typeof startSharedServer> | undefined;

export type Gate = (
  stage: "before" | "after",
  request: SeenRequest,
) => Promise<Response | void>;
export type SeenRequest = { method: string; path: string; body: unknown };

export type TestNocoDb = {
  address: string;
  token: string;
  tableId: string;
  records: object[];
  seen: SeenRequest[];
  gate: Gate;
  addOption: AddOption;
  rename: Rename;
  close: () => Promise<void>;
};

type Rename = (title: string) => Promise<void>;
type AddOption = (field: string, option: string) => Promise<void>;
type Answer = (request: Request) => Promise<Response>;
type Target = Pick<TestNocoDb, "token" | "tableId"> & {
  answer: Answer;
  addOption: AddOption;
  rename: Rename;
  close: () => Promise<void>;
};
type Recorder = Pick<TestNocoDb, "seen" | "gate">;

export function seedRecords(): object[] {
  const scenarios = listedRecords();
  const fillers = Array.from(
    { length: SEEDED_RECORDS - scenarios.length },
    (_, index) => ({ "Project Name": `Filler ${index + 1}` }),
  );
  return [...scenarios, ...fillers];
}

export async function openTestNocoDb(
  records: object[] = seedRecords(),
  fields = FIELDS,
  title?: string,
): Promise<TestNocoDb> {
  const target =
    process.env.PRJSYNC_TEST_NOCODB === "mirror"
      ? await openMirrorTable(records, fields, title)
      : openFakeTable(records, fields, title);
  const watched: Recorder = { seen: [], gate: async () => {} };
  const { token, tableId, answer, addOption, rename } = target;
  const name = `table${++opened}`;
  answers.set(name, (request) => record(request, answer, watched));
  sharedServer ??= startSharedServer();
  return Object.assign(watched, {
    token,
    tableId,
    records,
    addOption,
    rename,
    address: `http://127.0.0.1:${sharedServer.port}/${name}`,
    async close() {
      answers.delete(name);
      await target.close();
    },
  });
}

function startSharedServer() {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch(request) {
      const { origin, pathname, search } = new URL(request.url);
      const [, name = "", rest = ""] = /^\/(\w+)(\/.*)$/.exec(pathname) ?? [];
      const answer = answers.get(name);
      if (!answer) return new Response(null, { status: 503 });
      return answer(new Request(origin + rest + search, request));
    },
  });
  server.unref();
  return server;
}

export async function unusedAddress(): Promise<string> {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const address = `http://127.0.0.1:${server.port}`;
  await server.stop(true);
  return address;
}

function openFakeTable(
  records: object[],
  given: FieldDefinition[],
  title = "Projects",
): Target {
  const fields = structuredClone(given);
  const table = { id: FAKE_TABLE_ID, title, fields, records };
  return {
    token: FAKE_TOKEN,
    tableId: FAKE_TABLE_ID,
    answer: openFakeNocoDb(FAKE_TOKEN, table),
    rename: async (name) => void (table.title = name),
    addOption: async (name, option) =>
      void fields
        .find((field) => field.title === name)!
        .options!.push({ title: option }),
    close: async () => {},
  };
}

async function openMirrorTable(
  records: object[],
  fields: FieldDefinition[],
  title = `Client test ${crypto.randomUUID()}`,
): Promise<Target> {
  const connection = await readConnection(CONNECTION_FILE);
  const token = connection.PRJSYNC_LOCAL_TOKEN;
  const address = connection.PRJSYNC_LOCAL_URL;
  const mirror = new LocalNocoDb(address, { "xc-token": token });
  const tableId = await mirror.createTable(
    connection.PRJSYNC_LOCAL_BASE_ID,
    title,
    fields,
  );
  await mirror.insertRecords(tableId, records as Record<string, unknown>[]);
  return {
    token,
    tableId,
    answer: (request) => forward(request, address),
    rename: (name) => mirror.renameTable(tableId, name),
    addOption: (field, option) => mirror.addOption(tableId, field, option),
    close: () => mirror.deleteTable(tableId),
  };
}

async function record(
  request: Request,
  answer: Answer,
  watched: Recorder,
): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const text = await request.clone().text();
  const seen: SeenRequest = {
    method: request.method,
    path: pathname + search,
    body: text ? JSON.parse(text) : undefined,
  };
  watched.seen.push(seen);
  const early = await watched.gate("before", seen);
  if (early) return early;
  const answered = await answer(request);
  return (await watched.gate("after", seen)) ?? answered;
}

async function forward(request: Request, target: string): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const answer = await fetch(target + pathname + search, {
    method: request.method,
    headers: {
      "content-type": "application/json",
      "xc-token": request.headers.get("xc-token") ?? "",
    },
    body: (await request.text()) || undefined,
    redirect: "error",
    proxy: false,
  });
  return new Response(await answer.text(), { status: answer.status });
}

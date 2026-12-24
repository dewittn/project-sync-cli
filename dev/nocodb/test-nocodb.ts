import type { FieldDefinition } from "../definitions/definitions.ts";
import { readConnection } from "../mirror/connection.ts";
import { LocalNocoDb } from "../mirror/local-nocodb.ts";
import { CONNECTION_FILE } from "../paths.ts";
import { listedRecords } from "../scenarios/scenarios.ts";
import { startFakeNocoDb } from "./fake-nocodb.ts";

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

export type SeenRequest = { method: string; path: string; body: unknown };

export type TestNocoDb = {
  address: string;
  token: string;
  tableId: string;
  records: object[];
  seen: SeenRequest[];
  close: () => Promise<void>;
};

type Target = Omit<TestNocoDb, "seen" | "records">;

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
): Promise<TestNocoDb> {
  const target =
    process.env.PRJSYNC_TEST_NOCODB === "mirror"
      ? await openMirrorTable(records)
      : openFakeTable(records);
  const seen: SeenRequest[] = [];
  const recorder = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => forward(request, target.address, seen),
  });
  return {
    ...target,
    records,
    seen,
    address: `http://127.0.0.1:${recorder.port}`,
    async close() {
      await recorder.stop(true);
      await target.close();
    },
  };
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

function openFakeTable(records: object[]): Target {
  const server = startFakeNocoDb(FAKE_TOKEN, {
    id: FAKE_TABLE_ID,
    title: "Projects",
    fields: FIELDS,
    records,
  });
  return {
    address: `http://127.0.0.1:${server.port}`,
    token: FAKE_TOKEN,
    tableId: FAKE_TABLE_ID,
    close: () => server.stop(true),
  };
}

async function openMirrorTable(records: object[]): Promise<Target> {
  const connection = await readConnection(CONNECTION_FILE);
  const token = connection.PRJSYNC_LOCAL_TOKEN;
  const address = connection.PRJSYNC_LOCAL_URL;
  const mirror = new LocalNocoDb(address, { "xc-token": token });
  const tableId = await mirror.createTable(
    connection.PRJSYNC_LOCAL_BASE_ID,
    `Client test ${crypto.randomUUID()}`,
    FIELDS,
  );
  await mirror.insertRecords(tableId, records as Record<string, unknown>[]);
  return {
    address,
    token,
    tableId,
    close: () => mirror.deleteTable(tableId),
  };
}

async function forward(
  request: Request,
  target: string,
  seen: SeenRequest[],
): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const text = await request.text();
  seen.push({
    method: request.method,
    path: pathname + search,
    body: text ? JSON.parse(text) : undefined,
  });
  const answer = await fetch(target + pathname + search, {
    method: request.method,
    headers: {
      "content-type": "application/json",
      "xc-token": request.headers.get("xc-token") ?? "",
    },
    body: text || undefined,
    redirect: "error",
    proxy: false,
  });
  return new Response(await answer.text(), { status: answer.status });
}

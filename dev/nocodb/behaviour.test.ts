import { afterAll, beforeAll, expect, test } from "bun:test";
import { openTestNocoDb, type TestNocoDb } from "./test-nocodb.ts";

let nocodb: TestNocoDb;
let empty: TestNocoDb;

beforeAll(async () => {
  nocodb = await openTestNocoDb();
  empty = await openTestNocoDb([]);
}, 300_000);

afterAll(async () => {
  await nocodb.close();
  await empty.close();
});

async function send(
  method: string,
  path = "",
  body?: unknown,
  { address, token, tableId } = nocodb,
) {
  const response = await fetch(
    `${address}/api/v2/tables/${tableId}/records${path}`,
    {
      method,
      headers: { "content-type": "application/json", "xc-token": token },
      body: body === undefined ? undefined : JSON.stringify(body),
      proxy: false,
    },
  );
  return { status: response.status, body: await response.json() };
}

async function readPage(query: string, target = nocodb) {
  const { status, body } = await send("GET", query, undefined, target);
  expect(status).toBe(200);
  return body as {
    list: object[];
    pageInfo: { totalRows: number; isLastPage: boolean };
  };
}

test("a create answers with only the primary key", async () => {
  const kite = { "Project Name": "Kite" };
  expect(await send("POST", "", kite)).toEqual({
    status: 200,
    body: { Id: 201 },
  });
  expect(await send("POST", "", [kite, kite])).toEqual({
    status: 200,
    body: [{ Id: 202 }, { Id: 203 }],
  });
});

test("an update sent as a single object is accepted", async () => {
  expect(await send("PATCH", "", { Id: 1, Goal: "One object" })).toEqual({
    status: 200,
    body: { Id: 1 },
  });
  expect((await send("GET", "/1")).body).toMatchObject({ Goal: "One object" });
});

test("a field that the table lacks is ignored without an error", async () => {
  const update = [{ Id: 2, Nope: "x", Goal: "Kept" }];
  expect(await send("PATCH", "", update)).toEqual({
    status: 200,
    body: [{ Id: 2 }],
  });
  const { body } = await send("GET", "/2");
  expect(body).toMatchObject({
    "Project Name": "Lighthouse notes",
    Goal: "Kept",
  });
  expect(body).not.toHaveProperty("Nope");
});

test("a write may name a field by its column name, a read never does", async () => {
  await send("PATCH", "", [{ Id: 3, Project_Name: "By column" }]);
  const { body } = await send("GET", "/3");
  expect(body).toMatchObject({ "Project Name": "By column" });
  expect(body).not.toHaveProperty("Project_Name");
});

test("an emptied select field reads back as null, other fields as empty text", async () => {
  const emptied = { Goal: "", Area: "", Status: "", "Project Name": "" };
  await send("PATCH", "", [{ Id: 4, ...emptied }]);
  expect((await send("GET", "/4")).body).toMatchObject({
    ...emptied,
    Status: null,
  });
  const { body } = await send("POST", "", emptied);
  const { Id: id } = body as { Id: number };
  expect((await send("GET", `/${id}`)).body).toMatchObject({
    ...emptied,
    Status: null,
  });
});

test("numbers and booleans in text fields read back as text", async () => {
  const values = { "Project Name": 7, Goal: 12.5, "Things UUID": true };
  await send("PATCH", "", [{ Id: 5, ...values }]);
  expect((await send("GET", "/5")).body).toMatchObject({
    "Project Name": "7",
    Goal: "12.5",
    "Things UUID": "true",
  });
});

test("a record says when it was changed, and null before that", async () => {
  expect((await send("GET", "/6")).body).toMatchObject({ UpdatedAt: null });
  await send("PATCH", "", [{ Id: 6, Goal: "Changed" }]);
  expect((await send("GET", "/6")).body).toMatchObject({
    CreatedAt: expect.stringMatching(
      /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}\+00:00$/,
    ),
    UpdatedAt: expect.stringMatching(/^\d{4}-/),
  });
});

test.each([
  [
    "a key that is not a number",
    "GET",
    "/abc",
    undefined,
    422,
    "ERR_INVALID_PK_VALUE",
  ],
  [
    "an update with a key that is not a number",
    "PATCH",
    "",
    [{ Id: "1abc", Goal: "x" }],
    422,
    "ERR_INVALID_PK_VALUE",
  ],
  ["a missing record", "GET", "/9999", undefined, 404, "ERR_RECORD_NOT_FOUND"],
  [
    "an update of a missing record",
    "PATCH",
    "",
    [{ Id: 9999, Goal: "x" }],
    404,
    "ERR_RECORD_NOT_FOUND",
  ],
  [
    "an update without a primary key",
    "PATCH",
    "",
    [{ Goal: "x" }],
    404,
    "ERR_RECORD_NOT_FOUND",
  ],
  [
    "an offset past the last record",
    "GET",
    "?offset=5000",
    undefined,
    422,
    "ERR_INVALID_OFFSET_VALUE",
  ],
  [
    "a sort by an unknown field",
    "GET",
    "?sort=Nope",
    undefined,
    404,
    "ERR_FIELD_NOT_FOUND",
  ],
  [
    "more than 100 records in one call",
    "POST",
    "",
    Array.from({ length: 101 }, () => ({})),
    422,
    "ERR_MAX_PAYLOAD_LIMIT_EXCEEDED",
  ],
])("%s is refused", async (_, method, path, body, status, error) => {
  expect(await send(method, path, body)).toMatchObject({
    status,
    body: { error },
  });
});

test("an unknown option is refused without an error code", async () => {
  expect(await send("POST", "", { Area: "Personal,Nope" })).toEqual({
    status: 400,
    body: {
      msg: 'Invalid option(s) "Nope" provided for column "Area". Valid options are "Personal, Authoring"',
    },
  });
  expect(await send("POST", "", { Status: "Nope" })).toEqual({
    status: 400,
    body: {
      msg: 'Invalid option(s) "Nope" provided for column "Status". Valid options are "Potential Projects, Backlog, On Deck"',
    },
  });
});

test("an offset equal to the number of records is refused", async () => {
  const { totalRows } = (await readPage("")).pageInfo;
  expect((await send("GET", `?offset=${totalRows}`)).status).toBe(422);
});

test.each([
  ["?limit=100&offset=100", false],
  ["?limit=104&offset=104", true],
  ["?limit=25&offset=199", false],
  ["?limit=25&offset=201", true],
])("page %s: is it the last? %p", async (query, isLastPage) => {
  const { pageInfo } = await readPage(query);
  expect(pageInfo).toMatchObject({ totalRows: 204, isLastPage });
});

test("an empty table gives one empty page, which is the last", async () => {
  const { list, pageInfo } = await readPage("?limit=100&offset=0", empty);
  expect(list).toEqual([]);
  expect(pageInfo.isLastPage).toBeTrue();
});

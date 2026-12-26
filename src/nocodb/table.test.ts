import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  openTestNocoDb,
  type TestNocoDb,
  unusedAddress,
} from "../../dev/nocodb/test-nocodb.ts";
import { NocoDb } from "./nocodb.ts";
import { RequestError } from "./request-error.ts";
import { Table } from "./table.ts";
import { Token } from "./token.ts";

let nocodb: TestNocoDb;
let table: Table;

beforeAll(async () => {
  nocodb = await openTestNocoDb();
  table = await openTable();
}, 300_000);

afterAll(() => nocodb.close());

function openTable(
  tableId = nocodb.tableId,
  token = nocodb.token,
  address = nocodb.address,
): Promise<Table> {
  return Table.open(new NocoDb(address, new Token(token)), tableId);
}

async function failureOf(work: Promise<unknown>): Promise<RequestError> {
  const error = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(RequestError);
  return error as RequestError;
}

async function readById(id: unknown) {
  return (await table.readAll()).find((record) => record.Id === id);
}

test("the definition gives the field names and the primary key", () => {
  expect(table.primaryKey).toBe("Id");
  expect(table.fields.toSorted()).toEqual([
    "Area",
    "Goal",
    "Id",
    "Project Name",
    "Status",
    "Things UUID",
  ]);
});

test("a read returns every record when they end exactly at a page's end", async () => {
  const records = await table.readAll();
  expect(records.length).toBe(200);
  expect(records.map((record) => record["Project Name"])).toEqual(
    nocodb.records.map(
      (record) => (record as Record<string, unknown>)["Project Name"],
    ),
  );
});

test("a create returns the full record, and a read after it finds one more page", async () => {
  const created = await table.create({
    "Project Name": "Carve a walnut spoon",
    Goal: "One long, one short.",
    Area: "Personal",
    Status: "Backlog",
    "Things UUID": undefined,
  });
  expect(created).toMatchObject({
    Id: 201,
    "Project Name": "Carve a walnut spoon",
    Goal: "One long, one short.",
    Area: "Personal",
    Status: "Backlog",
    "Things UUID": null,
  });
  expect((await table.readAll()).at(-1)).toEqual(created);
});

test("an update goes out as a list, by display names, with the primary key", async () => {
  const record = (await table.readAll())[0]!;
  await table.update(table.idOf(record), {
    "Project Name": "Build an oak birdhouse",
  });
  expect(nocodb.seen.at(-1)).toEqual({
    method: "PATCH",
    path: `/api/v2/tables/${nocodb.tableId}/records`,
    body: [{ "Project Name": "Build an oak birdhouse", Id: record.Id }],
  });
  const updated = await readById(record.Id);
  expect(updated).toMatchObject({
    "Project Name": "Build an oak birdhouse",
    Goal: record.Goal,
  });
});

test("empty text clears a field, and missing and null values leave it alone", async () => {
  const { Id: id } = await table.create({
    "Project Name": "Bind a notebook",
    Goal: "Linen thread.",
    Area: "Personal",
    Status: "On Deck",
  });
  await table.update(id as number, {
    Goal: "",
    Area: "",
    Status: null,
    "Project Name": undefined,
  });
  expect(nocodb.seen.at(-1)!.body).toEqual([{ Goal: "", Area: "", Id: id }]);
  expect(await readById(id)).toMatchObject({
    "Project Name": "Bind a notebook",
    Goal: "",
    Area: "",
    Status: "On Deck",
  });
});

test("an emptied select field reads back as null", async () => {
  const { Id: id, Status: status } = await table.create({
    "Project Name": "Mend a kettle",
    Status: "Backlog",
  });
  expect(status).toBe("Backlog");
  await table.update(id as number, { Status: "" });
  expect(await readById(id)).toMatchObject({ Status: null });
});

test("text is sent as it is, with its spaces and line breaks", async () => {
  const goal = '  Two coats.\n\n🪁 Then "varnish" | wax.\n';
  const created = await table.create({
    "Project Name": " Spaced ",
    Goal: goal,
  });
  expect(created).toMatchObject({ "Project Name": " Spaced ", Goal: goal });
});

test("a field that the table lacks is refused before anything is sent", async () => {
  const before = nocodb.seen.length;
  const values = { "Project Name": "Kite", Project_Name: "Kite" };
  await expect(table.create(values)).rejects.toThrow(
    'has no field "Project_Name"',
  );
  await expect(table.update(1, values)).rejects.toThrow(
    'has no field "Project_Name"',
  );
  expect(nocodb.seen.length).toBe(before);
});

test("an HTTP error names the request, the status and the field", async () => {
  const error = await failureOf(
    table.create({ "Project Name": "Kite", Status: "Nowhere" }),
  );
  expect(error.message).toContain(
    `POST ${nocodb.address}/api/v2/tables/${nocodb.tableId}/records failed`,
  );
  expect(error.details).toMatchObject({
    method: "POST",
    status: 400,
    fields: ["Project Name", "Status"],
    fieldsNamed: ["Status"],
  });
});

test("an update of a record that does not exist is an HTTP error", async () => {
  const error = await failureOf(table.update(99_999, { Goal: "x" }));
  expect(error.details).toMatchObject({
    status: 404,
    code: "ERR_RECORD_NOT_FOUND",
    record: "99999",
  });
});

test("a wrong token is an HTTP error", async () => {
  const error = await failureOf(openTable(undefined, "another-token"));
  expect(error.details).toMatchObject({
    status: 401,
    code: "ERR_AUTHENTICATION_REQUIRED",
  });
});

test("a table that does not exist is named", async () => {
  await expect(openTable("mnosuchtable0001")).rejects.toThrow(
    "no table with the ID mnosuchtable0001",
  );
});

test("a refused connection is an error that names the request", async () => {
  const address = await unusedAddress();
  const error = await failureOf(openTable(undefined, undefined, address));
  expect(error.message).toContain(`GET ${address}/api/v2/meta/tables/`);
  expect(error.message).toContain("ECONNREFUSED");
});

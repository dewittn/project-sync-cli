import type { FieldDefinition } from "../definitions/definitions.ts";

type Values = Record<string, unknown>;
type Answer = { status: number; body: unknown };

export type FakeTable = {
  id: string;
  title: string;
  fields: FieldDefinition[];
  records: object[];
};

const PRIMARY_KEY = "Id";
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 1000;
const MAX_RECORDS_PER_CALL = 100;

export function openFakeNocoDb(
  token: string,
  table: FakeTable,
): (request: Request) => Promise<Response> {
  const fake = new FakeNocoDb(token, table);
  return async (request) => {
    const { status, body } = await fake.answer(request);
    return Response.json(body, { status });
  };
}

class FakeNocoDb {
  readonly #token: string;
  readonly #table: FakeTable;
  readonly #records: Values[] = [];
  #created = 0;

  constructor(token: string, table: FakeTable) {
    this.#token = token;
    this.#table = table;
    for (const record of table.records) this.#create(record as Values);
  }

  async answer(request: Request): Promise<Answer> {
    if (request.headers.get("xc-token") !== this.#token)
      return refuse(
        401,
        "ERR_AUTHENTICATION_REQUIRED",
        "Authentication required - Invalid token",
      );
    const { pathname, searchParams } = new URL(request.url);
    const [, meta, data, id] =
      /^\/api\/v2\/(?:meta\/tables\/(\w+)|tables\/(\w+)\/records(?:\/([^/]+))?)$/.exec(
        pathname,
      ) ?? [];
    const tableId = meta ?? data;
    if (!tableId) return refuse(404, "ERR_GENERIC_NOT_FOUND", "Not found");
    if (tableId !== this.#table.id)
      return refuse(404, "ERR_TABLE_NOT_FOUND", `Table '${tableId}' not found`);
    if (meta) return ok(this.#definition());
    if (id && !isNumeric(id)) return invalidKey(id);
    if (id) return this.#readOne(decodeURIComponent(id));
    if (request.method === "GET") return this.#readPage(searchParams);
    return this.#write(request.method, (await request.json()) as Values);
  }

  #definition(): object {
    const { id, title, fields } = this.#table;
    return {
      id,
      title,
      columns: [
        {
          title: PRIMARY_KEY,
          column_name: "id",
          uidt: "ID",
          pk: true,
          system: false,
        },
        {
          title: "CreatedAt",
          column_name: "created_at",
          uidt: "CreatedTime",
          pk: false,
          system: true,
        },
        {
          title: "UpdatedAt",
          column_name: "updated_at",
          uidt: "LastModifiedTime",
          pk: false,
          system: true,
        },
        ...fields.map((field) => ({
          title: field.title,
          column_name: toColumnName(field.title),
          uidt: field.type,
          pk: false,
          system: null,
          ...(field.options ? { colOptions: { options: field.options } } : {}),
        })),
      ],
    };
  }

  #readOne(id: string): Answer {
    const record = this.#find(id);
    return record ? ok(record) : missingRecord(id);
  }

  #readPage(query: URLSearchParams): Answer {
    const sort = query.get("sort");
    if (sort && sort !== PRIMARY_KEY)
      return refuse(404, "ERR_FIELD_NOT_FOUND", `Field '${sort}' not found`);
    const offset = Number(query.get("offset") ?? 0);
    const limit = Math.min(
      Number(query.get("limit") ?? DEFAULT_LIMIT),
      MAX_LIMIT,
    );
    const totalRows = this.#records.length;
    if (offset > 0 && offset >= totalRows)
      return refuse(
        422,
        "ERR_INVALID_OFFSET_VALUE",
        `Offset value '${offset}' is invalid`,
      );
    return ok({
      list: this.#records.slice(offset, offset + limit),
      pageInfo: {
        totalRows,
        page: Math.floor(offset / limit) + 1,
        pageSize: limit,
        isFirstPage: offset === 0,
        isLastPage: offset / limit + 1 >= Math.ceil(totalRows / limit),
      },
    });
  }

  #write(method: string, body: Values | Values[]): Answer {
    const items = (Array.isArray(body) ? body : [body]).map((item) =>
      this.#byTitle(item),
    );
    if (items.length > MAX_RECORDS_PER_CALL)
      return refuse(
        422,
        "ERR_MAX_PAYLOAD_LIMIT_EXCEEDED",
        `Maximum ${MAX_RECORDS_PER_CALL} entities are allowed per request`,
      );
    const refusal = items
      .map((item) => this.#findProblem(method, item))
      .find((problem) => problem);
    if (refusal) return refusal;
    const written = items.map((item) => this.#writeOne(method, item));
    return ok(Array.isArray(body) ? written : written[0]);
  }

  #writeOne(method: string, item: Values): Values {
    if (method === "POST") return this.#create(item);
    if (method === "DELETE") return this.#delete(item);
    return this.#update(item);
  }

  #byTitle(item: Values): Values {
    const titles = new Map(
      this.#table.fields.map(({ title }) => [toColumnName(title), title]),
    );
    const byColumn = Object.entries(item).filter(([name]) => titles.has(name));
    return {
      ...Object.fromEntries(
        byColumn.map(([name, value]) => [titles.get(name), value]),
      ),
      ...item,
    };
  }

  #findProblem(method: string, item: Values): Answer | undefined {
    const id = String(item[PRIMARY_KEY] ?? "unknown");
    if (method === "PATCH" && item[PRIMARY_KEY] && !isNumeric(id))
      return invalidKey(id);
    if (method !== "POST" && !this.#find(id)) return missingRecord(id);
    for (const { title, type, options } of this.#table.fields) {
      const value = item[title];
      const allowed = options?.map((option) => option.title);
      if (!allowed || !value) continue;
      const chosen =
        type === "MultiSelect" ? String(value).split(",") : [value];
      const unknown = chosen.filter(
        (choice) => !allowed.includes(String(choice)),
      );
      if (!unknown.length) continue;
      return {
        status: 400,
        body: {
          msg: `Invalid option(s) "${unknown.join(", ")}" provided for column "${title}". Valid options are "${allowed.join(", ")}"`,
        },
      };
    }
    return undefined;
  }

  #create(item: Values): Values {
    const record: Values = {
      [PRIMARY_KEY]: ++this.#created,
      CreatedAt: now(),
      UpdatedAt: null,
    };
    for (const { title, type } of this.#table.fields)
      record[title] = toStored(type, item[title]);
    this.#records.push(record);
    return { [PRIMARY_KEY]: record[PRIMARY_KEY] };
  }

  #update(item: Values): Values {
    const record = this.#find(String(item[PRIMARY_KEY]))!;
    for (const { title, type } of this.#table.fields)
      if (item[title] !== undefined)
        record[title] = toStored(type, item[title]);
    record.UpdatedAt = now();
    return { [PRIMARY_KEY]: item[PRIMARY_KEY] };
  }

  #delete(item: Values): Values {
    const record = this.#find(String(item[PRIMARY_KEY]))!;
    this.#records.splice(this.#records.indexOf(record), 1);
    return { [PRIMARY_KEY]: item[PRIMARY_KEY] };
  }

  #find(id: string): Values | undefined {
    return this.#records.find((record) => String(record[PRIMARY_KEY]) === id);
  }
}

function toColumnName(title: string): string {
  return title.replaceAll(" ", "_");
}

function toStored(type: string, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (type === "SingleSelect" && value === "") return null;
  return String(value);
}

function now(): string {
  return new Date().toISOString().replace("T", " ").replace("Z", "+00:00");
}

function isNumeric(id: string): boolean {
  return /^-?\d+$/.test(id);
}

function invalidKey(id: string): Answer {
  return refuse(
    422,
    "ERR_INVALID_PK_VALUE",
    `Primary key value '${id}' is invalid for column '${PRIMARY_KEY}'`,
  );
}

function ok(body: unknown): Answer {
  return { status: 200, body };
}

function refuse(status: number, error: string, message: string): Answer {
  return { status, body: { error, message } };
}

function missingRecord(id: string): Answer {
  return refuse(404, "ERR_RECORD_NOT_FOUND", `Record '${id}' not found`);
}

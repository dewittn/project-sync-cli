import { Failure } from "../failure.ts";
import type { NocoDb } from "./nocodb.ts";
import { NotSentError, RequestError } from "./request-error.ts";

const PAGE_SIZE = 100;
const TABLE_ID = /^\w+$/;

export type FieldValue = string | number | boolean | null | undefined;
export type FieldValues = Record<string, FieldValue>;
export type RecordId = string | number;
export type TableRecord = Record<string, unknown>;

type Column = { title: string; pk?: unknown; system?: unknown };
type Definition = { title: string; columns: Column[] };
type Page = { list: TableRecord[]; pageInfo: { isLastPage: boolean } };

export class Table {
  readonly title: string;
  readonly fields: string[];
  readonly primaryKey: string;
  readonly #nocodb: NocoDb;
  readonly #records: string;

  private constructor(
    nocodb: NocoDb,
    tableId: string,
    { title, columns }: Definition,
  ) {
    const key = columns.find(({ pk }) => Boolean(pk));
    if (!key)
      throw new Failure(`The NocoDB table "${title}" has no primary key.`);
    this.title = title;
    this.fields = columns
      .filter(({ system }) => !system)
      .map((column) => column.title);
    this.primaryKey = key.title;
    this.#nocodb = nocodb;
    this.#records = `/api/v2/tables/${tableId}/records`;
  }

  static async open(nocodb: NocoDb, tableId: string): Promise<Table> {
    if (!TABLE_ID.test(tableId))
      throw new Failure(
        "The table ID may hold only letters, digits and underscores.",
      );
    const definition = await readDefinition(nocodb, tableId);
    const names = [
      definition.title,
      ...definition.columns.map(({ title }) => title),
    ];
    if (names.some((name) => nocodb.hasTokenPieceIn(name)))
      throw new Failure(
        `A table or field name in the table ${tableId} shares four characters in a row with the token, so the table is not used. That can be chance. Make a new token in NocoDB and save it with \`prjsync config --set\`.`,
      );
    return new Table(nocodb, tableId, definition);
  }

  idOf(record: TableRecord): RecordId {
    if (this.#hasId(record)) return record[this.primaryKey] as RecordId;
    throw new Failure(
      `A record of the table "${this.title}" came without its primary key "${this.primaryKey}".`,
    );
  }

  async readAll(): Promise<TableRecord[]> {
    const records: TableRecord[] = [];
    while (true) {
      const query = new URLSearchParams({
        sort: this.primaryKey,
        limit: String(PAGE_SIZE),
        offset: String(records.length),
      });
      const { list, pageInfo } = await this.#nocodb.send(
        "GET",
        `${this.#records}?${query}`,
        { isExpected: isPage },
      );
      records.push(...list);
      if (pageInfo.isLastPage) return records;
    }
  }

  async create(values: FieldValues): Promise<TableRecord> {
    const body = this.#toBody(values);
    const created = await this.#nocodb.send("POST", this.#records, {
      body,
      fields: Object.keys(body),
      isExpected: (answer) => this.#hasId(answer),
    });
    return this.#readCreated(this.idOf(created));
  }

  async update(id: RecordId, values: FieldValues): Promise<void> {
    const body = this.#toBody(values);
    await this.#nocodb.send("PATCH", this.#records, {
      body: [{ ...body, [this.primaryKey]: id }],
      fields: Object.keys(body),
      record: String(id),
      isExpected: (answer): answer is TableRecord[] =>
        Array.isArray(answer) &&
        answer.length === 1 &&
        this.#hasId(answer[0], id),
    });
  }

  async #readCreated(id: RecordId): Promise<TableRecord> {
    const path = `${this.#records}/${encodeURIComponent(id)}`;
    try {
      return await this.#nocodb.send("GET", path, {
        record: String(id),
        written: "yes",
        isExpected: (answer) => this.#hasId(answer, id),
      });
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      throw new RequestError(
        error.request,
        error.outcome,
        `Record ${id} was created, but reading it back failed. `,
      );
    }
  }

  #hasId(record: unknown, expected?: RecordId): record is TableRecord {
    const id = (record as TableRecord | null)?.[this.primaryKey];
    if (typeof id === "string" && this.#nocodb.hasTokenPieceIn(id))
      return false;
    if (typeof id !== "string" && typeof id !== "number") return false;
    return expected === undefined || String(id) === String(expected);
  }

  #toBody(values: FieldValues): FieldValues {
    const given = Object.entries(values).filter(
      ([, value]) => value !== undefined && value !== null,
    );
    const unknown = given.find(([name]) => !this.fields.includes(name));
    if (unknown)
      throw new NotSentError(
        `The table "${this.title}" has no field "${unknown[0]}".`,
      );
    return Object.fromEntries(given);
  }
}

async function readDefinition(
  nocodb: NocoDb,
  tableId: string,
): Promise<Definition> {
  try {
    return await nocodb.send("GET", `/api/v2/meta/tables/${tableId}`, {
      isExpected: isDefinition,
    });
  } catch (error) {
    const isMissing =
      error instanceof RequestError &&
      error.outcome.code === "ERR_TABLE_NOT_FOUND";
    if (!isMissing) throw error;
    throw new Failure(
      `NocoDB has no table with the ID ${tableId}, which the settings name.`,
    );
  }
}

function isDefinition(value: unknown): value is Definition {
  const { title, columns } = (value ?? {}) as Partial<Definition>;
  return (
    typeof title === "string" &&
    Array.isArray(columns) &&
    columns.every((column) => typeof column?.title === "string")
  );
}

function isPage(value: unknown): value is Page {
  const { list, pageInfo } = (value ?? {}) as Partial<Page>;
  if (!Array.isArray(list) || typeof pageInfo?.isLastPage !== "boolean")
    return false;
  return list.length > 0 || pageInfo.isLastPage;
}

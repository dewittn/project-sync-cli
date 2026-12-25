import { Failure } from "../failure.ts";
import type { TableField, TableShape } from "../planning/input.ts";
import type { Content, NocoDb } from "./nocodb.ts";
import { NotSentError, RequestError, type Written } from "./request-error.ts";

const PAGE_SIZE = 100;
const TABLE_ID = /^\w+$/;

export type FieldValue = string | number | boolean | null | undefined;
export type FieldValues = Record<string, FieldValue>;
export type RecordId = string | number;
export type TableRecord = Record<string, unknown>;

type Column = {
  title: string;
  uidt?: unknown;
  pk?: unknown;
  system?: unknown;
  colOptions?: { options?: unknown } | null;
};
type Definition = { title: string; columns: Column[] };
type Page = {
  list: TableRecord[];
  pageInfo: { isLastPage: boolean; totalRows?: unknown };
};
type OnCreated = (id: RecordId) => Promise<void> | void;

export class Table {
  readonly title: string;
  readonly fields: string[];
  readonly primaryKey: string;
  readonly shape: TableShape;
  readonly #nocodb: NocoDb;
  readonly #records: string;
  readonly #tableId: string;
  readonly #writesOnlyTo: string | undefined;
  #isNameChecked = false;

  private constructor(
    nocodb: NocoDb,
    tableId: string,
    { title, columns }: Definition,
    writesOnlyTo?: string,
  ) {
    const key = columns.find(({ pk }) => Boolean(pk));
    if (!key)
      throw new Failure(`The NocoDB table "${title}" has no primary key.`);
    this.title = title;
    this.primaryKey = key.title;
    this.shape = {
      title,
      primaryKey: key.title,
      fields: columns.filter(({ system }) => !system).map(toField),
    };
    this.fields = this.shape.fields.map((field) => field.title);
    this.#nocodb = nocodb;
    this.#tableId = tableId;
    this.#writesOnlyTo = writesOnlyTo;
    this.#records = `/api/v2/tables/${tableId}/records`;
  }

  static async open(
    nocodb: NocoDb,
    tableId: string,
    { writesOnlyTo }: { writesOnlyTo?: string } = {},
  ): Promise<Table> {
    if (!TABLE_ID.test(tableId))
      throw new Failure(
        "The table ID may hold only letters, digits and underscores.",
      );
    const definition = await readDefinition(nocodb, tableId);
    const names = [
      definition.title,
      ...definition.columns
        .map(toField)
        .flatMap(({ title, options = [] }) => [title, ...options]),
    ];
    if (names.some((name) => nocodb.hasTokenPieceIn(name)))
      throw new Failure(
        `A table or field name in the table ${tableId} shares four characters in a row with the token, so the table is not used. That can be chance. Make a new token in NocoDB and save it with \`prjsync config --set\`.`,
      );
    return new Table(nocodb, tableId, definition, writesOnlyTo);
  }

  idOf(record: TableRecord): RecordId {
    if (this.#hasId(record)) return record[this.primaryKey] as RecordId;
    throw new Failure(
      `A record of the table "${this.title}" came without its primary key "${this.primaryKey}".`,
    );
  }

  holdsToken(data: unknown): boolean {
    return this.#nocodb.isTokenIn(data);
  }

  async readAll(): Promise<TableRecord[]> {
    const records: TableRecord[] = [];
    const totals = new Set<unknown>();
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
      totals.add(pageInfo.totalRows ?? null);
      if (!pageInfo.isLastPage) continue;
      const [total] = totals;
      const isComplete = total === null || total === records.length;
      if (totals.size === 1 && isComplete) return records;
      throw new Failure(
        `NocoDB gave ${records.length} records of the table "${this.title}" and said that it holds ${[...totals].map(String).join(", then ")}. The table may have changed during the read. Run the command again.`,
      );
    }
  }

  async read(id: RecordId): Promise<TableRecord | undefined> {
    try {
      return await this.#readOne(id);
    } catch (error) {
      const isMissing =
        error instanceof RequestError &&
        error.outcome.code === "ERR_RECORD_NOT_FOUND";
      if (isMissing) return undefined;
      throw error;
    }
  }

  async create(
    values: FieldValues,
    onCreated: OnCreated = () => {},
  ): Promise<TableRecord> {
    const body = this.#toBody(values);
    const created = await this.#write("POST", {
      body,
      fields: Object.keys(body),
      isExpected: (answer): answer is TableRecord => this.#hasId(answer),
    });
    const id = this.idOf(created);
    await onCreated(id);
    return this.#readCreated(id);
  }

  async update(id: RecordId, values: FieldValues): Promise<void> {
    const body = this.#toBody(values);
    await this.#write("PATCH", {
      body: [{ ...body, [this.primaryKey]: id }],
      fields: Object.keys(body),
      record: String(id),
      isExpected: (answer): answer is TableRecord[] =>
        Array.isArray(answer) &&
        answer.length === 1 &&
        this.#hasId(answer[0], id),
    });
  }

  async #write<T>(method: "POST" | "PATCH", content: Content<T>): Promise<T> {
    await this.#checkName();
    return this.#nocodb.send(method, this.#records, content);
  }

  async #checkName(): Promise<void> {
    const wanted = this.#writesOnlyTo;
    if (wanted === undefined || this.#isNameChecked) return;
    const found = await readDefinition(this.#nocodb, this.#tableId).catch(
      (error: unknown) => {
        if (!(error instanceof Failure)) throw error;
        throw new NotSentError(
          `The name of the table could not be checked. ${error.message}`,
        );
      },
    );
    if (found.title !== wanted)
      throw new NotSentError(
        `The table ${this.#tableId} is no longer named "${wanted}".`,
      );
    this.#isNameChecked = true;
  }

  #readOne(id: RecordId, written?: Written): Promise<TableRecord> {
    const path = `${this.#records}/${encodeURIComponent(id)}`;
    return this.#nocodb.send("GET", path, {
      record: String(id),
      written,
      isExpected: (answer) => this.#hasId(answer, id),
    });
  }

  async #readCreated(id: RecordId): Promise<TableRecord> {
    try {
      return await this.#readOne(id, "yes");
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

function toField({ title, uidt, colOptions }: Column): TableField {
  const type = typeof uidt === "string" ? uidt : "";
  const options: unknown = colOptions?.options;
  if (!Array.isArray(options)) return { title, type };
  const names = (options as ({ title?: unknown } | null)[])
    .map((option) => option?.title)
    .filter((name) => typeof name === "string");
  return { title, type, options: names };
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

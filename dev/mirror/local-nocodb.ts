import type {
  FieldDefinition,
  TableDefinitions,
} from "../definitions/definitions.ts";
import type { MirrorRecord } from "./records.ts";

const TIMEOUT_MS = 30_000;
const RECORDS_PER_CALL = 100;
const ADMIN_EMAIL = "mirror@prjsync.invalid";
const NAME = "prjsync local mirror";

type Created = { id: string; token: string; fk_workspace_id: string };
type TableAnswer = {
  columns: {
    id: string;
    title: string;
    uidt: string;
    colOptions: { options: object[] };
  }[];
};
type RecordPage = { list: MirrorRecord[]; pageInfo: { isLastPage: boolean } };

export type LocalAccess = {
  baseId: string;
  tableId: string;
  token: string;
  mcpId: string;
  mcpToken: string;
};
export type Login = { email: string; password: string };

export class LocalNocoDb {
  #url: string;
  #headers: Record<string, string>;

  constructor(url: string, headers: Record<string, string>) {
    this.#url = url;
    this.#headers = headers;
  }

  static async signUp(
    url: string,
  ): Promise<{ client: LocalNocoDb; login: Login }> {
    const login = {
      email: ADMIN_EMAIL,
      password: `Aa1!${crypto.randomUUID()}`,
    };
    const { token } = await new LocalNocoDb(url, {}).#call<Created>(
      "POST",
      "/api/v1/auth/user/signup",
      login,
    );
    return { client: new LocalNocoDb(url, { "xc-auth": token }), login };
  }

  async createProjects(definitions: TableDefinitions): Promise<LocalAccess> {
    await this.#deleteSampleBases();
    const base = await this.#call<Created>("POST", "/api/v2/meta/bases/", {
      title: NAME,
    });
    const tableId = await this.createTable(
      base.id,
      definitions.table,
      definitions.fields,
    );
    const { token } = await this.#call<Created>("POST", "/api/v1/tokens", {
      description: NAME,
    });
    const mcpPath = `/api/v2/internal/${base.fk_workspace_id}/${base.id}?operation=mcpCreate`;
    const mcp = await this.#call<Created>("POST", mcpPath, { title: NAME });
    return {
      baseId: base.id,
      tableId,
      token,
      mcpId: mcp.id,
      mcpToken: mcp.token,
    };
  }

  async createTable(
    baseId: string,
    title: string,
    fields: FieldDefinition[],
  ): Promise<string> {
    const { id } = await this.#call<Created>(
      "POST",
      `/api/v2/meta/bases/${baseId}/tables`,
      { title, table_name: title, columns: fields.map(toColumn) },
    );
    return id;
  }

  async deleteTable(tableId: string): Promise<void> {
    await this.#call("DELETE", `/api/v2/meta/tables/${tableId}`);
  }

  async renameTable(tableId: string, title: string): Promise<void> {
    await this.#call("PATCH", `/api/v2/meta/tables/${tableId}`, {
      title,
      table_name: title,
    });
  }

  getTable(tableId: string): Promise<unknown> {
    return this.#call("GET", `/api/v2/meta/tables/${tableId}`);
  }

  async addOption(
    tableId: string,
    field: string,
    option: string,
  ): Promise<void> {
    const { columns } = (await this.getTable(tableId)) as TableAnswer;
    const { id, uidt, colOptions } = columns.find(
      ({ title }) => title === field,
    )!;
    await this.#call("PATCH", `/api/v2/meta/columns/${id}`, {
      title: field,
      uidt,
      colOptions: { options: [...colOptions.options, { title: option }] },
    });
  }

  async listTableNames(): Promise<string[]> {
    const names: string[] = [];
    for (const base of await this.#listBases()) {
      const { list } = await this.#call<{ list: { title: string }[] }>(
        "GET",
        `/api/v2/meta/bases/${base.id}/tables`,
      );
      names.push(...list.map(({ title }) => title));
    }
    return names;
  }

  async insertRecords(tableId: string, records: MirrorRecord[]): Promise<void> {
    for (let start = 0; start < records.length; start += RECORDS_PER_CALL) {
      await this.#call(
        "POST",
        recordsPath(tableId),
        records.slice(start, start + RECORDS_PER_CALL),
      );
    }
  }

  async listRecords(tableId: string): Promise<MirrorRecord[]> {
    const records: MirrorRecord[] = [];
    while (true) {
      const query = `?sort=Id&limit=${RECORDS_PER_CALL}&offset=${records.length}`;
      const { list, pageInfo } = await this.#call<RecordPage>(
        "GET",
        recordsPath(tableId) + query,
      );
      records.push(...list);
      if (pageInfo.isLastPage || list.length === 0) return records;
    }
  }

  async #listBases(): Promise<Created[]> {
    return (await this.#call<{ list: Created[] }>("GET", "/api/v2/meta/bases/"))
      .list;
  }

  async #deleteSampleBases(): Promise<void> {
    for (const base of await this.#listBases())
      await this.#call("DELETE", `/api/v2/meta/bases/${base.id}`);
  }

  async #call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(this.#url + path, {
      method,
      headers: { "content-type": "application/json", ...this.#headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      proxy: false,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(
        `The local NocoDB refused ${method} ${path} (HTTP ${response.status}): ${text}`,
      );
    return JSON.parse(text) as T;
  }
}

function recordsPath(tableId: string): string {
  return `/api/v2/tables/${tableId}/records`;
}

function toColumn({
  title,
  type,
  isDisplayValue,
  options,
}: FieldDefinition): object {
  return {
    title,
    uidt: type,
    pv: isDisplayValue,
    colOptions: options && { options },
  };
}

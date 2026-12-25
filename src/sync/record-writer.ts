import { Failure } from "../failure.ts";
import {
  NotSentError,
  RequestError,
  type Written,
} from "../nocodb/request-error.ts";
import type { FieldValues, Table, TableRecord } from "../nocodb/table.ts";
import type { MappedFields } from "../planning/mapping.ts";
import type { FieldChange, RecordId } from "../planning/plan.ts";
import { cleanText, isSameText, normalizeTitle } from "../planning/texts.ts";
import type { JournaledWrite } from "./journal.ts";
import { RecordsError } from "./json-lines.ts";
import type { Values } from "./result.ts";
import { textOf } from "./values.ts";

export type WriteOutcome = {
  written: Written;
  problem: string | null;
  id?: RecordId;
  held?: string;
  failure?: Partial<FailedWrite>;
};

export type FailedWrite = {
  message: string;
  details: Record<string, unknown>;
};

const NOT_WRITTEN = "This was not written.";

export class RecordWriter {
  readonly #table: Table;
  readonly #fields: MappedFields;
  readonly #knownIds: Set<string>;

  constructor(table: Table, fields: MappedFields, records: TableRecord[]) {
    this.#table = table;
    this.#fields = fields;
    this.#knownIds = new Set(records.map((row) => String(table.idOf(row))));
  }

  async checkBeforeCreation(
    id: RecordId,
    expected: Values,
  ): Promise<WriteOutcome | undefined> {
    const checked = await attempt(async () => {
      const obstacle = await this.#findObstacle(id, expected);
      return obstacle ? refused(obstacle) : { written: "no", problem: null };
    });
    return checked.problem === null ? undefined : checked;
  }

  async #findObstacle(
    id: RecordId,
    expected: Values,
  ): Promise<string | undefined> {
    const current = await this.#table.read(id);
    if (!current) return `Record ${id} is no longer in NocoDB.`;
    const changed = Object.keys(expected).find(
      (field) => textOf(current[field]) !== textOf(expected[field]),
    );
    if (changed === undefined) return undefined;
    return `"${changed}" of record ${id} has changed since it was read.`;
  }

  async update(
    id: RecordId,
    expected: Values,
    changes: FieldChange[],
    journaled: JournaledWrite,
  ): Promise<WriteOutcome> {
    const outcome = await attempt(async (setWritten) => {
      const obstacle = await this.#findObstacle(id, expected);
      if (obstacle) return refused(obstacle);
      const values = toValues(changes);
      const old = changes.map(({ field }) => [field, expected[field] ?? null]);
      await journaled.start(Object.fromEntries(old) as Values, values);
      setWritten("maybe");
      await this.#table.update(id, values);
      return this.#compare(await this.#table.read(id), changes, id);
    });
    return this.#withGoal(outcome, id, textOf(expected[this.#goalField]));
  }

  async create(
    projectId: string,
    changes: FieldChange[],
    journaled: JournaledWrite,
  ): Promise<WriteOutcome> {
    let id: RecordId | undefined;
    const outcome = await attempt(
      async (setWritten) => {
        const values = toValues(changes);
        const obstacle = await this.#findTwin(projectId, values);
        if (obstacle) return refused(obstacle);
        await journaled.start({}, values);
        setWritten("maybe");
        const created = await this.#table.create(values, async (newId) => {
          id = newId;
          this.#knownIds.add(String(newId));
          await journaled.created(newId);
        });
        return this.#compare(created, changes, id!);
      },
      () => id,
    );
    return this.#withGoal(outcome, id);
  }

  get #goalField(): string {
    return this.#fields.notes?.title ?? "";
  }

  async #withGoal(
    outcome: WriteOutcome,
    id: RecordId | undefined,
    before?: string,
  ): Promise<WriteOutcome> {
    if (outcome.written === "no" || id === undefined) return outcome;
    let { held } = outcome;
    if (held === undefined) {
      const found = await this.#table.read(id).catch(ignoreFailure);
      held = found && textOf(found[this.#goalField]);
    }
    const isStillOld = outcome.problem !== null && held === before;
    return { ...outcome, held: isStillOld ? undefined : held };
  }

  #compare(
    found: TableRecord | undefined,
    changes: FieldChange[],
    id: RecordId,
  ): WriteOutcome {
    const outcome = compare(found, changes, id);
    return found
      ? { ...outcome, held: textOf(found[this.#goalField]) }
      : outcome;
  }

  async #findTwin(
    projectId: string,
    values: FieldValues,
  ): Promise<string | undefined> {
    const { id, title } = this.#fields;
    const wanted = normalizeTitle(textOf(values[title.title]));
    const twin = (await this.#table.readAll()).find((row) => {
      if (cleanText(textOf(row[id.title])) === projectId) return true;
      const isNew = !this.#knownIds.has(String(this.#table.idOf(row)));
      return isNew && normalizeTitle(textOf(row[title.title])) === wanted;
    });
    if (!twin) return undefined;
    return `Record ${this.#table.idOf(twin)} for this project has appeared since the records were read.`;
  }
}

async function attempt(
  write: (setWritten: (written: Written) => void) => Promise<WriteOutcome>,
  createdId: () => RecordId | undefined = () => undefined,
): Promise<WriteOutcome> {
  let written: Written = "no";
  try {
    return await write((next) => (written = next));
  } catch (error) {
    if (error instanceof RecordsError || !(error instanceof Failure))
      throw error;
    const said = saidWritten(error);
    return {
      written: said ?? written,
      problem: said ? error.message : `${error.message} ${describe(written)}`,
      id: createdId(),
      failure: { details: error.details },
    };
  }
}

function ignoreFailure(error: unknown): undefined {
  if (!(error instanceof Failure)) throw error;
}

function saidWritten(error: Failure): Written | undefined {
  if (error instanceof RequestError) return error.outcome.written;
  return error instanceof NotSentError ? "no" : undefined;
}

function describe(written: Written): string {
  return written === "no"
    ? NOT_WRITTEN
    : "It may have been written all the same.";
}

function refused(problem: string): WriteOutcome {
  return { written: "no", problem: `${problem} ${NOT_WRITTEN}` };
}

function toValues(changes: FieldChange[]): FieldValues {
  return Object.fromEntries(changes.map(({ field, to }) => [field, to]));
}

function compare(
  found: TableRecord | undefined,
  changes: FieldChange[],
  id: RecordId,
): WriteOutcome {
  if (!found)
    return {
      written: "maybe",
      problem: `Record ${id} is gone after it was written.`,
      id,
    };
  const wrong = changes.filter(
    ({ field, property, to }) =>
      !isAsWritten(textOf(found[field]), to, property === "area"),
  );
  if (wrong.length === 0) return { written: "yes", problem: null, id };
  const names = wrong.map(({ field }) => `"${field}"`).join(", ");
  return {
    written: "yes",
    problem: `NocoDB confirmed the change, but record ${id} reads back with a different ${names}.`,
    id,
  };
}

function isAsWritten(found: string, sent: string, isList: boolean): boolean {
  if (!isList) return isSameText(found, sent);
  const sorted = (text: string) => text.split(",").toSorted().join(",");
  return sorted(found) === sorted(sent);
}

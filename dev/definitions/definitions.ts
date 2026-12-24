import { isDeepStrictEqual } from "node:util";

export type FieldOption = { title: string; color?: string };

export type FieldDefinition = {
  title: string;
  type: string;
  isDisplayValue?: true;
  options?: FieldOption[];
};

export type TableDefinitions = {
  source: string;
  table: string;
  fields: FieldDefinition[];
};

type ApiColumn = {
  title?: unknown;
  uidt?: unknown;
  system?: unknown;
  pv?: unknown;
  colOptions?: {
    options?: { title: string; color?: string | null; order?: number }[];
  };
};

const EXPECTED_TABLE = "Projects";
export const TYPES_WITH_OPTIONS = ["SingleSelect", "MultiSelect"];
export const TYPES_SET_BY_NOCODB = [
  "ID",
  "CreatedTime",
  "LastModifiedTime",
  "CreatedBy",
  "LastModifiedBy",
];
const TYPES_WITH_VALUES = [
  "SingleLineText",
  "LongText",
  "Number",
  "Decimal",
  "Currency",
  "Percent",
  "Rating",
  "Duration",
  "Date",
  "DateTime",
  "Year",
  "Time",
  "Checkbox",
  "URL",
  "Email",
  "PhoneNumber",
];
const REBUILDABLE_TYPES = [
  ...TYPES_WITH_VALUES,
  ...TYPES_WITH_OPTIONS,
  ...TYPES_SET_BY_NOCODB,
];

export function toDefinitions(
  table: unknown,
  source: string,
): TableDefinitions {
  const { title, columns } = (table ?? {}) as {
    title?: unknown;
    columns?: ApiColumn[];
  };
  if (typeof title !== "string")
    throw new Error('The table definition lacks "title".');
  if (!Array.isArray(columns))
    throw new Error('The table definition lacks "columns".');
  const fields = columns.filter(({ system }) => !system).map(toField);
  return checkDefinitions({ source, table: title, fields });
}

export function checkDefinitions(value: unknown): TableDefinitions {
  const definitions = (value ?? {}) as TableDefinitions;
  if (definitions.table !== EXPECTED_TABLE) {
    throw new Error(
      `The definitions are for the table "${definitions.table}", not "${EXPECTED_TABLE}".`,
    );
  }
  if (!Array.isArray(definitions.fields) || definitions.fields.length === 0) {
    throw new Error("The definitions list no fields.");
  }
  definitions.fields.forEach(checkField);
  return definitions;
}

export function hasSameFields(
  one: TableDefinitions,
  other: TableDefinitions,
): boolean {
  return isDeepStrictEqual(
    sortByTitle(one.fields).map(withoutColors),
    sortByTitle(other.fields).map(withoutColors),
  );
}

export function sortByTitle(fields: FieldDefinition[]): FieldDefinition[] {
  return fields.toSorted((a, b) => a.title.localeCompare(b.title));
}

function withoutColors({ options, ...field }: FieldDefinition): object {
  return { ...field, options: options?.map(({ title }) => title) };
}

function toField({ title, uidt, pv, colOptions }: ApiColumn): FieldDefinition {
  const field: FieldDefinition = { title: String(title), type: String(uidt) };
  if (pv) field.isDisplayValue = true;
  if (!TYPES_WITH_OPTIONS.includes(field.type)) return field;
  const options = [...(colOptions?.options ?? [])].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0),
  );
  field.options = options.map(({ title, color }) =>
    color ? { title, color } : { title },
  );
  return field;
}

function checkField({ title, type, options }: FieldDefinition): void {
  if (typeof title !== "string" || typeof type !== "string")
    throw new Error("A field lacks its title or its type.");
  if (!REBUILDABLE_TYPES.includes(type)) {
    throw new Error(
      `The field "${title}" has the type ${type}, which the rebuild cannot recreate.`,
    );
  }
  if (TYPES_WITH_OPTIONS.includes(type) && !Array.isArray(options)) {
    throw new Error(`The field "${title}" lacks its select options.`);
  }
}

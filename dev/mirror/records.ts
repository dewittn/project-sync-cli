import {
  checkDefinitions,
  type FieldDefinition,
  type TableDefinitions,
  TYPES_SET_BY_NOCODB,
  TYPES_WITH_OPTIONS,
} from "../definitions/definitions.ts";

export type MirrorRecord = Record<string, unknown>;

export async function loadDefinitions(file: string): Promise<TableDefinitions> {
  return namingFile("definitions", file, async () =>
    checkDefinitions(await Bun.file(file).json()),
  );
}

export async function loadExport(
  file: string,
  definitions: TableDefinitions,
): Promise<MirrorRecord[]> {
  return namingFile("export", file, async () => {
    const records = await Bun.file(file).json();
    if (!Array.isArray(records) || records.length === 0)
      throw new Error("It holds no list of records.");
    return toMirrorRecords(records, definitions);
  });
}

export function toMirrorRecords(
  records: object[],
  { fields }: TableDefinitions,
): MirrorRecord[] {
  const fieldsByTitle = new Map(fields.map((field) => [field.title, field]));
  return records.map((record, index) => {
    const values = Object.entries(record).filter(([title, value]) => {
      const field = fieldsByTitle.get(title);
      if (!field)
        throw new Error(
          `Record ${index + 1} has the field "${title}", which the definitions lack.`,
        );
      checkOptions(field, value, index);
      return value !== null && !TYPES_SET_BY_NOCODB.includes(field.type);
    });
    return Object.fromEntries(values);
  });
}

function checkOptions(
  { title, type, options = [] }: FieldDefinition,
  value: unknown,
  index: number,
): void {
  if (value === null || !TYPES_WITH_OPTIONS.includes(type)) return;
  const chosen =
    type === "MultiSelect" ? String(value).split(",") : [String(value)];
  const hasUnknown = chosen.some(
    (choice) => !options.some((option) => option.title === choice),
  );
  if (hasUnknown)
    throw new Error(
      `Record ${index + 1} has a value in "${title}" that is not one of its options.`,
    );
}

async function namingFile<T>(
  kind: string,
  file: string,
  load: () => Promise<T>,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    throw new Error(
      `The ${kind} file ${file} cannot be used: ${(error as Error).message}`,
      { cause: error },
    );
  }
}

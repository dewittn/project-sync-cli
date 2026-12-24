import { Failure } from "../failure.ts";
import type { FieldMappings } from "../settings/config.ts";
import { holdsMany, type TableField, type TableShape } from "./input.ts";
import type { Property } from "./plan.ts";
import { NEW_RECORD_STATUS } from "./status.ts";

export type MappedFields = {
  title: TableField;
  id: TableField;
  status: TableField;
  notes?: TableField;
  area?: TableField;
};

const PROPERTIES: Property[] = ["title", "id", "notes", "area", "status"];
export const REQUIRED: Property[] = ["title", "id", "status"];

export function checkFieldsExist(
  tableTitle: string,
  fieldNames: string[],
  fieldMappings: FieldMappings,
): void {
  const unknown = Object.keys(fieldMappings).find(
    (name) => !fieldNames.includes(name),
  );
  if (unknown === undefined) return;
  throw new Failure(
    `The config maps the field "${unknown}", which the table "${tableTitle}" does not have. Remove it with \`prjsync map --remove "${unknown}"\`.`,
  );
}

export function resolveMapping(
  table: TableShape,
  fieldMappings: FieldMappings,
): MappedFields {
  checkFieldsExist(
    table.title,
    table.fields.map(({ title }) => title),
    fieldMappings,
  );
  checkProperties(table, fieldMappings);
  const found = PROPERTIES.map((property) => [
    property,
    findField(table, fieldMappings, property),
  ]);
  const fields = Object.fromEntries(found) as MappedFields;
  if (!fields.status.options?.includes(NEW_RECORD_STATUS))
    throw new Failure(
      `The field "${fields.status.title}" has no option "${NEW_RECORD_STATUS}", which every new record starts at. Add it in NocoDB.`,
    );
  checkAreaOptions(fields.area);
  return fields;
}

function checkAreaOptions(field?: TableField): void {
  if (!field || !holdsMany(field)) return;
  const unusable = field.options?.find((option) => option.includes(","));
  if (unusable === undefined) return;
  throw new Failure(
    `The field "${field.title}" has the option "${unusable}". NocoDB separates several values with commas, so an option with a comma can't be told apart. Rename it in NocoDB.`,
  );
}

function checkProperties(
  { primaryKey }: TableShape,
  fieldMappings: FieldMappings,
): void {
  for (const [field, property] of Object.entries(fieldMappings)) {
    if (!PROPERTIES.includes(property as Property))
      throw new Failure(
        `The config maps the field "${field}" to "${property}", which Things does not have. Remove it with \`prjsync map --remove "${field}"\`.`,
      );
    if (field === primaryKey)
      throw new Failure(
        `The config maps the field "${field}", which is the table's primary key and can't be written. Remove it with \`prjsync map --remove "${field}"\`.`,
      );
  }
}

function findField(
  { fields }: TableShape,
  fieldMappings: FieldMappings,
  property: Property,
): TableField | undefined {
  const mapped = fields.filter(
    ({ title }) =>
      Object.hasOwn(fieldMappings, title) && fieldMappings[title] === property,
  );
  if (mapped.length > 1)
    throw new Failure(
      `The config maps ${mapped.map(({ title }) => `"${title}"`).join(" and ")} to "${property}". Remove all but one with \`prjsync map --remove\`.`,
    );
  if (!mapped.length && REQUIRED.includes(property))
    throw new Failure(
      `The config maps no field to "${property}", which a sync needs. Add it with \`prjsync map --add '<field>:${property}'\`.`,
    );
  return mapped[0];
}

import { Failure } from "../failure.ts";
import { holdsMany, type PlanningInput, type TableField } from "./input.ts";
import type { MappedFields } from "./mapping.ts";
import { compareIds } from "./order.ts";
import type { Property, RecordId, RecordRef } from "./plan.ts";
import { isClosedStatus } from "./status.ts";
import { cleanText } from "./texts.ts";

export type SyncRecord = {
  ref: RecordRef;
  projectId: string;
  areas: string[];
  isClosed: boolean;
  held: Record<Property, string | null>;
};

export function readRecords(
  { table, records }: Pick<PlanningInput, "table" | "records">,
  fields: MappedFields,
): SyncRecord[] {
  return records
    .map((record) => readRecord(record, table.primaryKey, fields))
    .toSorted((a, b) => compareIds(a.ref.id, b.ref.id));
}

function readRecord(
  record: Record<string, unknown>,
  primaryKey: string,
  fields: MappedFields,
): SyncRecord {
  const id = record[primaryKey];
  if (typeof id !== "string" && typeof id !== "number")
    throw new Failure(
      `A record came without its primary key "${primaryKey}", so nothing is planned.`,
    );
  const read = (field?: TableField) => readValue(record, id, field);
  const held = {
    title: read(fields.title),
    id: read(fields.id),
    notes: read(fields.notes),
    area: read(fields.area),
    status: read(fields.status),
  };
  const status = cleanText(held.status ?? "") || null;
  return {
    ref: { id, title: cleanText(held.title ?? ""), status },
    projectId: cleanText(held.id ?? ""),
    areas: splitAreas(held.area ?? "", fields.area),
    isClosed: isClosedStatus(status),
    held,
  };
}

function readValue(
  record: Record<string, unknown>,
  id: RecordId,
  field?: TableField,
): string | null {
  const value = field && record[field.title];
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  throw new Failure(
    `Record ${id} holds something other than text in "${field!.title}", so nothing is planned.`,
  );
}

function splitAreas(value: string, field?: TableField): string[] {
  const areas = field && holdsMany(field) ? value.split(",") : [value];
  return areas.map((area) => area.trim()).filter((area) => area !== "");
}

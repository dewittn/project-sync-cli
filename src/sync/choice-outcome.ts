import type { TableRecord } from "../nocodb/table.ts";
import type { MappedFields } from "../planning/mapping.ts";
import type { RecordId, RecordRef } from "../planning/plan.ts";
import { cleanText, isSameText } from "../planning/texts.ts";
import type { Choice, WrittenPart, WrittenParts } from "./choices.ts";
import type { ChoiceChange } from "./journal.ts";
import type { Snapshot } from "./tasks.ts";
import { isSameId, textOf } from "./values.ts";

type Read = {
  records?: TableRecord[];
  things?: Snapshot["things"];
  primaryKey: string;
  fields: MappedFields;
};
type Verdict = keyof WrittenParts;
type Sorted = { part: WrittenPart; verdict: Verdict };

const WEIGHTS: Record<Verdict, number> = { unclear: 0, found: 1, written: 2 };

export function findCleared(
  { clears }: Choice,
  { written, found }: WrittenParts,
  { id: idField }: MappedFields,
): RecordRef[] {
  const parts = [...written, ...found];
  return clears
    .map(({ record }) => record)
    .filter(({ id }) =>
      parts.some(
        ({ recordId, fields }) =>
          isSameId(recordId, id) && fields.includes(idField.title),
      ),
    );
}

export function hasBegun(
  {
    resolution,
    project,
    record,
    before,
    clears,
    proposal,
    text,
    isTrial,
  }: Choice,
  changes: ChoiceChange[],
  { id, notes }: MappedFields,
  isSameProject: (one: string, other: string) => boolean,
): boolean {
  const sent = changes
    .filter(({ written }) => written !== "no")
    .map(({ change }) => change);
  const isSent = (recordId: RecordId, field: string) =>
    sent.some(
      (one) =>
        one.side === "nocodb" &&
        isSameId(one.recordId, recordId) &&
        field in one.new,
    );
  switch (resolution) {
    case "link": {
      const held = cleanText(textOf(before.record?.[id.title]));
      const changed =
        held === project!.id ||
        (clears.length > 0 && isSameProject(held, project!.id))
          ? clears.map((one) => one.record)
          : [record!];
      return changed.every((one) => isSent(one.id, id.title));
    }
    case "set-status":
      return isSent(record!.id, proposal!.field);
    case "text": {
      const goalField = notes?.title ?? "";
      const isNoteSent = sent.some(
        (one) => one.side === "things" && "notes" in one.new,
      );
      return (
        (isTrial ||
          isNoteSent ||
          isSameText(before.project?.notes ?? "", text!)) &&
        (isSameText(textOf(before.record?.[goalField]), text!) ||
          isSent(record!.id, goalField))
      );
    }
    default:
      return sent.length > 0;
  }
}

export function hasLanded(
  { resolution, project, record, proposal }: Choice,
  { records = [], primaryKey, fields }: Read,
): boolean {
  if (resolution === "set-status")
    return records.some(
      (row) =>
        isSameId(row[primaryKey] as string, record!.id) &&
        textOf(row[proposal!.field]) === proposal!.to,
    );
  if (resolution !== "link" && resolution !== "create") return false;
  const [own, ...others] = records.filter(
    (row) => cleanText(textOf(row[fields.id.title])) === project!.id,
  );
  if (!own || others.length) return false;
  return (
    resolution === "create" || isSameId(own[primaryKey] as string, record!.id)
  );
}

export function sortChanges(changes: ChoiceChange[], read: Read): Sorted[] {
  return changes.flatMap(({ change, written: said }) => {
    if (said === "no") return [];
    const { side, action, projectId, recordId, title } = change;
    return Object.keys(change.new).flatMap((field) => {
      const verdict = judge(said, lookFor(change, field, read));
      const fields = [field];
      const part = { side, action, projectId, recordId, title, fields };
      return verdict ? [{ part, verdict }] : [];
    });
  });
}

export function joinChanges(sorted: Sorted[]): WrittenParts {
  const strongest = new Map<string, Sorted>();
  for (const one of sorted) {
    const key = JSON.stringify(one.part);
    const known = strongest.get(key);
    if (!known || WEIGHTS[one.verdict] > WEIGHTS[known.verdict])
      strongest.set(key, one);
  }
  const joined: WrittenParts = { written: [], found: [], unclear: [] };
  const parts = new Map<string, WrittenPart>();
  for (const { part, verdict } of strongest.values()) {
    const key = JSON.stringify({ ...part, fields: verdict });
    const known = parts.get(key);
    if (known) {
      known.fields.push(...part.fields);
      continue;
    }
    const added = { ...part, fields: [...part.fields] };
    parts.set(key, added);
    joined[verdict].push(added);
  }
  return joined;
}

function judge(
  said: ChoiceChange["written"],
  seen: ChoiceChange["written"],
): Verdict | undefined {
  if (said === "yes") return seen === "no" ? "unclear" : "written";
  if (seen === "no") return undefined;
  return seen === "yes" ? "found" : "unclear";
}

function lookFor(
  { side, action, projectId, recordId, ...change }: ChoiceChange["change"],
  field: string,
  { records, primaryKey, fields, things }: Read,
): ChoiceChange["written"] {
  const isIn = (held: Record<string, unknown>, values: typeof change.new) =>
    isSameValue(held[field], values[field]);
  if (action === "create") {
    if (side === "things" || !records) return "maybe";
    const own = records.find(
      (row) => cleanText(textOf(row[fields.id.title])) === projectId,
    );
    if (!own) return "no";
    const isWhole = Object.entries(change.new).every(([name, value]) =>
      isSameValue(own[name], value),
    );
    return isWhole ? "yes" : "maybe";
  }
  const held =
    side === "things"
      ? things?.open.find(({ id }) => id === projectId)
      : records?.find((row) => isSameId(row[primaryKey] as string, recordId));
  if (!held) return "maybe";
  if (isIn(held, change.new)) return "yes";
  return isIn(held, change.old) ? "no" : "maybe";
}

function isSameValue(one: unknown, other: unknown): boolean {
  if (Array.isArray(one) && Array.isArray(other))
    return one.toSorted().join("\n") === other.toSorted().join("\n");
  return isSameText(textOf(one), textOf(other));
}

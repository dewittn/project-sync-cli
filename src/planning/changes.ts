import type { OpenProject } from "../things/projects.ts";
import { holdsMany, type SyncedTexts, type TableField } from "./input.ts";
import { raiseIssue } from "./issues.ts";
import type { MappedFields } from "./mapping.ts";
import type {
  FieldChange,
  Issue,
  NoteChange,
  ProjectDecision,
  Property,
  Texts,
} from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { NEW_RECORD_STATUS, planTags } from "./status.ts";
import { agreeOnText, cleanText, isSameText } from "./texts.ts";

export type Changes = Pick<
  ProjectDecision,
  "recordChanges" | "note" | "tags" | "texts"
>;
type PartialChanges = {
  recordChanges?: FieldChange[];
  note?: NoteChange | null;
  texts?: Texts;
  issues?: Issue[];
};

export const NO_CHANGES: Changes = {
  recordChanges: [],
  note: null,
  tags: null,
  texts: null,
};

export function planChanges(
  project: OpenProject,
  record: SyncRecord | null,
  fields: MappedFields,
  lastSynced?: Texts,
  whyNoteReplaces?: string,
): { changes: Changes; issues: Issue[] } {
  const parts: PartialChanges[] = [
    planTitle(project, record, fields.title),
    planLink(project, record, fields.id),
    fields.notes
      ? planTexts(project, record, fields.notes, lastSynced, whyNoteReplaces)
      : {},
    fields.area ? planArea(project, record, fields.area) : {},
    record ? {} : planNewStatus(fields.status),
  ];
  const status = record ? record.ref.status : NEW_RECORD_STATUS;
  return {
    changes: {
      recordChanges: parts.flatMap(({ recordChanges = [] }) => recordChanges),
      note: parts.find(({ note }) => note)?.note ?? null,
      tags: planTags(project.tags, status, fields.status.options ?? []),
      texts: parts.find(({ texts }) => texts)?.texts ?? null,
    },
    issues: parts.flatMap(({ issues = [] }) => issues),
  };
}

export function untitledIssue(
  { id, title }: OpenProject,
  record: SyncRecord | null,
): Issue {
  return raiseIssue({
    kind: "invalid_value",
    project: { id, title },
    record: record?.ref ?? null,
    property: "title",
    value: title,
    why: "The project has no title in Things, so no name can be written.",
  });
}

function planTitle(
  project: OpenProject,
  record: SyncRecord | null,
  field: TableField,
): PartialChanges {
  if (!cleanText(project.title))
    return { issues: [untitledIssue(project, record)] };
  return write("title", field, record, project.title, "The title in Things.");
}

function planLink(
  { id }: OpenProject,
  record: SyncRecord | null,
  field: TableField,
): PartialChanges {
  if (record?.projectId === id) return {};
  return write("id", field, record, id, "Links the record to its project.");
}

function planTexts(
  project: OpenProject,
  record: SyncRecord | null,
  field: TableField,
  lastSynced?: Texts,
  whyNoteReplaces?: string,
): PartialChanges {
  const goal = record?.held.notes ?? "";
  const held = { note: project.notes, goal };
  const ownNote = cleanText(project.notes);
  const agreed =
    whyNoteReplaces && ownNote
      ? { text: ownNote, why: whyNoteReplaces, isMerged: false }
      : agreeOnText(held, lastSynced);
  if (!agreed) return { texts: held };
  const { text, why, isMerged } = agreed;
  const merge = isMerged
    ? raiseIssue({
        kind: "notes_merged",
        project: { id: project.id, title: project.title },
        record: record?.ref,
        why,
        note: project.notes,
        goal,
        merged: text,
      })
    : undefined;
  const { recordChanges = [] } = text
    ? write("notes", field, record, text, why)
    : {};
  const note = isSameText(project.notes, text)
    ? null
    : { from: project.notes, to: text, why };
  return {
    recordChanges,
    note,
    texts: {
      note: note?.to ?? held.note,
      goal: recordChanges[0]?.to ?? held.goal,
    },
    issues: merge && [merge],
  };
}

function planArea(
  project: OpenProject,
  record: SyncRecord | null,
  field: TableField,
): PartialChanges {
  const area = project.area?.trim();
  if (!area) return {};
  if (!field.options?.includes(area))
    return {
      issues: [
        raiseIssue({
          kind: "invalid_value",
          project: { id: project.id, title: project.title },
          record: record?.ref ?? null,
          property: "area",
          value: area,
          why: `"${area}" is not an option of the field "${field.title}". Add it in NocoDB.`,
        }),
      ],
    };
  const held = record?.areas ?? [];
  if (held.includes(area)) return {};
  const keepsOthers = holdsMany(field) && held.length > 1;
  return write(
    "area",
    field,
    record,
    keepsOthers ? [...held, area].join(",") : area,
    keepsOthers
      ? "The area in Things is added to the record's areas."
      : "The area in Things.",
  );
}

function planNewStatus(field: TableField): PartialChanges {
  return write(
    "status",
    field,
    null,
    NEW_RECORD_STATUS,
    "Every new record starts here.",
  );
}

function write(
  property: Property,
  { title: field }: TableField,
  record: SyncRecord | null,
  value: string,
  why: string,
): PartialChanges {
  const from = record?.held[property] ?? null;
  const to = cleanText(value);
  if (isSameText(from ?? "", to)) return {};
  return { recordChanges: [{ field, property, from, to, why }] };
}

export function findSyncedTexts(
  lastSynced: SyncedTexts[],
  project: OpenProject,
  { ref }: SyncRecord,
): Texts | undefined {
  const [first, ...others] = lastSynced.filter(
    ({ projectId, recordId }) =>
      projectId === project.id && String(recordId) === String(ref.id),
  );
  const isCertain = others.every(
    ({ note, goal }) =>
      isSameText(note, first!.note) && isSameText(goal, first!.goal),
  );
  return isCertain ? first : undefined;
}

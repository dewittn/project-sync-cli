import { invalid } from "./fake-refusal.ts";
import type { ThingsItem } from "../../src/things/items.ts";

type Args = Record<string, unknown>;
export type Change = {
  type: string;
  operation?: string;
  id?: string;
  attributes: Record<string, unknown>;
};

const SUPPORTED_ATTRIBUTES: Record<string, string[]> = {
  create: ["title", "notes", "area-id", "tags", "when"],
  update: ["tags", "add-tags", "notes", "append-notes"],
};
const MAX_NOTES_LENGTH = 75_000;
const MAX_TITLE_LENGTH = 4_000;
const WHEN_PATTERN =
  /^((evening|\d{4}-\d{2}-\d{2})(@([01]\d|2[0-3]):[0-5]\d)?|anytime|someday)$/;
const ID_LENGTH = 22;
const ID_CHARACTERS =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function toChanges(args: Args): Change[] {
  const extra = Object.keys(args).find(
    (name) => name !== "items" && name !== "dryRun",
  );
  if (extra)
    throw invalid(`"${extra}" isn't allowed (allowed: dryRun, items).`);
  if (args.dryRun !== undefined && typeof args.dryRun !== "boolean")
    throw invalid('"dryRun" must be a boolean.');
  if (!Array.isArray(args.items)) throw invalid('"items" must be an array.');
  if (args.items.length === 0)
    throw invalid('"items" must have at least 1 item.');
  args.items.forEach(refuseUnsupportedChange);
  return args.items as Change[];
}

function refuseUnsupportedChange(
  change: Partial<Change> | null,
  index: number,
): void {
  if (change?.type !== "project")
    throw invalid(`"items[${index}]": the fake server only supports projects.`);
  const { operation = "create", id, attributes } = change;
  const supported = SUPPORTED_ATTRIBUTES[operation];
  if (!supported)
    throw invalid(
      `"items[${index}].operation" must be one of "create", "update".`,
    );
  if (operation === "update" && id === undefined)
    throw invalid(`"items[${index}].id" is required.`);
  if (id !== undefined && typeof id !== "string")
    throw invalid(`"items[${index}].id" must be a string.`);
  if (!attributes || typeof attributes !== "object") {
    throw invalid(`"items[${index}].attributes" is required.`);
  }
  const other = Object.keys(attributes).find(
    (name) => !supported.includes(name),
  );
  if (other)
    throw invalid(
      `"items[${index}].attributes.${other}": to ${operation} a project, the fake server only supports ${supported.join(", ")}.`,
    );
}

export function applyChanges(
  items: ThingsItem[],
  changes: Change[],
): { changed: ThingsItem[]; assignedIDs: Record<string, string> } {
  const assignedIDs: Record<string, string> = {};
  const changed = changes.map((change, index) => {
    if (change.operation === "update")
      return updateProject(items, change, index);
    const project = createProject(items, change, index);
    if (change.id !== undefined) assignedIDs[change.id] = project.id;
    return project;
  });
  return { changed, assignedIDs };
}

function createProject(
  items: ThingsItem[],
  change: Change,
  index: number,
): ThingsItem {
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const project: ThingsItem = {
    type: "project",
    id: newThingsId(),
    attributes: {
      title: newTitle(change, index),
      when: newWhen(change, index),
      "creation-date": now,
      "modification-date": now,
    },
  };
  setOrRemove(project, "area-id", newAreaId(items, change, index));
  setOrRemove(project, "tags", changedTags(items, project, change, index));
  setOrRemove(project, "notes", changedNotes(project, change, index));
  items.push(project);
  return project;
}

function newThingsId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH));
  return [...bytes]
    .map((byte) => ID_CHARACTERS[byte % ID_CHARACTERS.length])
    .join("");
}

function newTitle(change: Change, index: number): string {
  const title = textAttribute(change, index, "title", MAX_TITLE_LENGTH);
  if (!title?.trim())
    throw invalid(`"items[${index}].attributes.title" is required.`);
  if (/[\r\n]/.test(title))
    throw invalid(`"items[${index}].attributes.title" must be one line.`);
  return title;
}

function newWhen(change: Change, index: number): string {
  const when = textAttribute(change, index, "when") ?? "anytime";
  if (!WHEN_PATTERN.test(when))
    throw invalid(
      `"items[${index}].attributes.when" must be a date, evening, anytime or someday.`,
    );
  return when;
}

function newAreaId(items: ThingsItem[], change: Change, index: number): string {
  const areaId = textAttribute(change, index, "area-id") ?? "";
  const isKnown = items.some(
    ({ type, id }) => type === "area" && id === areaId,
  );
  if (areaId === "" || isKnown) return areaId;
  throw invalid(
    `"items[${index}].attributes.area-id": there is no area with the ID ${areaId}.`,
  );
}

function updateProject(
  items: ThingsItem[],
  change: Change,
  index: number,
): ThingsItem {
  const project = items.find(
    ({ type, id }) => type === "project" && id === change.id,
  );
  if (!project)
    throw invalid(
      `"items[${index}].id": there is no project with the ID ${change.id}.`,
    );
  setOrRemove(project, "tags", changedTags(items, project, change, index));
  setOrRemove(project, "notes", changedNotes(project, change, index));
  return project;
}

function setOrRemove(
  { attributes }: ThingsItem,
  name: string,
  value: string | string[],
): void {
  if (value.length === 0) delete attributes[name];
  if (value.length > 0) attributes[name] = value;
}

function changedNotes(
  { attributes }: ThingsItem,
  change: Change,
  index: number,
): string {
  const notes =
    textAttribute(change, index, "notes", MAX_NOTES_LENGTH) ??
    String(attributes.notes ?? "");
  const added =
    textAttribute(change, index, "append-notes", MAX_NOTES_LENGTH) ?? "";
  return [notes, added].filter((text) => text !== "").join("\n");
}

function textAttribute(
  change: Change,
  index: number,
  name: string,
  maxLength = Infinity,
): string | undefined {
  const asked = change.attributes[name];
  if (asked === undefined) return undefined;
  if (typeof asked !== "string")
    throw invalid(`"items[${index}].attributes.${name}" must be a string.`);
  if (asked.length > maxLength)
    throw invalid(
      `"items[${index}].attributes.${name}" must have at most ${maxLength} characters.`,
    );
  return asked;
}

function changedTags(
  items: ThingsItem[],
  project: ThingsItem,
  change: Change,
  index: number,
): string[] {
  const replacing = tagTitles(items, change, index, "tags");
  const adding = tagTitles(items, change, index, "add-tags") ?? [];
  const current = (project.attributes.tags ?? []) as string[];
  return [...new Set([...(replacing ?? current), ...adding])];
}

function tagTitles(
  items: ThingsItem[],
  change: Change,
  index: number,
  name: string,
): string[] | undefined {
  const asked = change.attributes[name];
  if (asked === undefined) return undefined;
  if (!Array.isArray(asked))
    throw invalid(`"items[${index}].attributes.${name}" must be an array.`);
  const known = items
    .filter(({ type }) => type === "tag")
    .map(({ attributes }) => String(attributes.title));
  return asked.map((title) => {
    const match = known.find(
      (tag) => tag.toLowerCase() === String(title).toLowerCase(),
    );
    if (!match)
      throw invalid(
        `"items[${index}].attributes.${name}": there is no tag titled "${title}".`,
      );
    return match;
  });
}

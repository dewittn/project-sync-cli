import type { McpSession } from "./mcp-session.ts";
import { findAllItems, type ThingsItem } from "./find-items-client.ts";

type Check = (value: unknown) => boolean;

export type ProjectReport = {
  counts: {
    open: number;
    repeating: number;
    trashed: number;
    completed: number;
    canceled: number;
  };
  fieldCounts: Record<string, number>;
  unknownFields: string[];
  sample: { project: ThingsItem; areaName: string; status: string } | undefined;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const WHEN_WORD = /^(evening(@([01]\d|2[0-3]):[0-5]\d)?|anytime|someday)?$/;
const WHEN_DATE = /^\d{4}-\d{2}-\d{2}(@([01]\d|2[0-3]):[0-5]\d)?$/;
const DATE_LENGTH = "yyyy-mm-dd".length;
const REPEAT_UNITS = ["day", "week", "month", "year"];

const isText: Check = (value) => typeof value === "string";
const isFlag: Check = (value) => typeof value === "boolean";
const isObject: Check = (value) => typeof value === "object" && value !== null;
const isTextList: Check = (value) =>
  Array.isArray(value) && value.every(isText);
const isDate: Check = (value) => {
  const text = String(value);
  const time = Date.parse(`${text}T00:00:00Z`);
  if (!DATE.test(text) || Number.isNaN(time)) return false;
  return new Date(time).toISOString().startsWith(text);
};
const startsWithDate: Check = (value) =>
  isDate(String(value).slice(0, DATE_LENGTH));
const isDateTime: Check = (value) =>
  isText(value) && DATE_TIME.test(String(value)) && startsWithDate(value);
const isDeadline: Check = (value) => value === "" || isDate(value);
const isWhen: Check = (value) => {
  if (!isText(value)) return false;
  if (WHEN_WORD.test(String(value))) return true;
  return WHEN_DATE.test(String(value)) && startsWithDate(value);
};
const isRepeat: Check = (value) => {
  if (!isObject(value)) return false;
  const { every, unit } = value as { every?: unknown; unit?: unknown };
  return Number.isInteger(every) && REPEAT_UNITS.includes(String(unit));
};

const KNOWN_ATTRIBUTES: Record<string, Check> = {
  title: isText,
  notes: isText,
  "area-id": isText,
  tags: isTextList,
  when: isWhen,
  deadline: isDeadline,
  repeat: isRepeat,
  "repeating-id": isText,
  trashed: isFlag,
  completed: isFlag,
  canceled: isFlag,
  "completion-date": isDateTime,
  "creation-date": isDateTime,
  "modification-date": isDateTime,
  "new-in-today": isFlag,
};
const NEEDED_ON_SOME_PROJECT = ["notes", "tags", "area-id"];
const SAMPLE_FIELDS = ["title", "notes", "tags", "area-id", "completion-date"];

export async function reportProjects(
  session: McpSession,
): Promise<ProjectReport> {
  const areaNames = toAreaNames(
    await findAllItems(session, { types: ["area"] }),
  );
  const open = await findAllItems(session, {
    types: ["project"],
    status: ["open"],
  });
  const closed = await findAllItems(session, {
    types: ["project"],
    status: ["completed", "canceled"],
  });
  const projects = [...open, ...closed];

  projects.forEach((project) => checkProject(project, areaNames));
  open.forEach(checkOpen);
  closed.forEach(checkClosed);
  const fieldCounts = countFields(projects);
  const missing = NEEDED_ON_SOME_PROJECT.find((name) => !fieldCounts[name]);
  if (missing)
    throw new Error(`No project in the answer has the field "${missing}".`);

  return {
    counts: countProjects(projects),
    fieldCounts,
    unknownFields: findUnknownFields(projects),
    sample: pickSample(closed, areaNames),
  };
}

function toAreaNames(areas: ThingsItem[]): Map<string, string> {
  return new Map(
    areas.map((area) => {
      requireIdentity(area, "area");
      requireField(area, "title", area.attributes?.title);
      return [area.id, String(area.attributes.title)];
    }),
  );
}

function requireField(item: ThingsItem, name: string, value: unknown): void {
  if (!isText(value))
    throw new Error(
      `The ${item.type ?? "item"} ${item.id ?? "without an id"} lacks the field "${name}".`,
    );
}

function requireIdentity(item: ThingsItem, type: string): void {
  if (item.type !== type)
    throw new Error(`An item has the "type" ${item.type}, not ${type}.`);
  requireField(item, "id", item.id || undefined);
}

function checkProject(
  project: ThingsItem,
  areaNames: Map<string, string>,
): void {
  requireIdentity(project, "project");
  if (!isObject(project.attributes))
    throw new Error(`The project ${project.id} lacks the field "attributes".`);
  requireField(project, "title", project.attributes.title);
  for (const [name, value] of Object.entries(project.attributes)) {
    const isExpected = KNOWN_ATTRIBUTES[name];
    if (isExpected && !isExpected(value))
      throw new Error(
        `The field "${name}" of the project ${project.id} has an unexpected value.`,
      );
  }
  const areaId = project.attributes["area-id"];
  if (areaId !== undefined && !areaNames.has(String(areaId))) {
    throw new Error(
      `The "area-id" of the project ${project.id} matches no area.`,
    );
  }
}

function checkOpen({ id, attributes }: ThingsItem): void {
  const wrong = ["completed", "canceled", "completion-date"].find(
    (name) => attributes[name],
  );
  if (wrong)
    throw new Error(
      `The project ${id} came back as open but has the field "${wrong}".`,
    );
}

function checkClosed(project: ThingsItem): void {
  const { completed, canceled } = project.attributes;
  if (!completed && !canceled)
    throw new Error(
      `The closed project ${project.id} lacks the field "completed" or "canceled".`,
    );
  requireField(
    project,
    "completion-date",
    project.attributes["completion-date"],
  );
}

function kindOf({ attributes }: ThingsItem): keyof ProjectReport["counts"] {
  if (attributes.trashed) return "trashed";
  if (attributes.repeat) return "repeating";
  if (attributes.completed) return "completed";
  return attributes.canceled ? "canceled" : "open";
}

function countProjects(projects: ThingsItem[]): ProjectReport["counts"] {
  const counts = {
    open: 0,
    repeating: 0,
    trashed: 0,
    completed: 0,
    canceled: 0,
  };
  projects.forEach((project) => counts[kindOf(project)]++);
  return counts;
}

function countFields(projects: ThingsItem[]): Record<string, number> {
  const names = Object.keys(KNOWN_ATTRIBUTES);
  return Object.fromEntries(
    names.map((name) => [
      name,
      projects.filter(({ attributes }) => name in attributes).length,
    ]),
  );
}

function findUnknownFields(projects: ThingsItem[]): string[] {
  const names = projects.flatMap(({ attributes }) => Object.keys(attributes));
  return [...new Set(names)].filter((name) => !(name in KNOWN_ATTRIBUTES));
}

function pickSample(
  closed: ThingsItem[],
  areaNames: Map<string, string>,
): ProjectReport["sample"] {
  const project = closed.find(({ attributes }) =>
    SAMPLE_FIELDS.every((name) => name in attributes),
  );
  if (!project) return undefined;
  const areaName = areaNames.get(String(project.attributes["area-id"]))!;
  return {
    project,
    areaName,
    status: project.attributes.completed ? "completed" : "canceled",
  };
}

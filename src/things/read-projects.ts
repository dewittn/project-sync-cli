import { ThingsError } from "./errors.ts";
import { findAllItems, lacks, type ThingsItem } from "./items.ts";
import type { ToolCaller } from "./mcp-session.ts";
import { isDateTime, type ProjectItem, toProjectItem } from "./project-item.ts";
import type { OpenProject, ThingsProjects } from "./projects.ts";
import { isText } from "./values.ts";

const EVERY_STATUS = ["open", "completed", "canceled"];
const USED_BY_SOME_PROJECT = ["title", "notes", "tags", "area-id"];
const OFTEN_UNUSED = ["repeat", "trashed"];
const KNOWN_FIELDS = new Set([
  ...USED_BY_SOME_PROJECT,
  ...OFTEN_UNUSED,
  "when",
  "deadline",
  "repeating-id",
  "completed",
  "canceled",
  "completion-date",
  "creation-date",
  "modification-date",
  "new-in-today",
]);

export async function readProjects(
  session: ToolCaller,
): Promise<ThingsProjects> {
  const areas = await readAreas(session);
  const areaNames = new Map(areas.map(({ id, name }) => [id, name]));
  const items = await findAllItems(session, {
    types: ["project"],
    status: EVERY_STATUS,
  });
  const projects = items.map(toProjectItem);
  checkFieldsInUse(items);

  const read: ThingsProjects = {
    open: [],
    closed: [],
    setAside: [],
    areas: areas.map(({ name }) => name),
  };
  for (const project of projects) {
    const { id, title, state, closedOn, round } = project;
    const withArea = toOpenProject(project, areaNames);
    if (state === "repeating" || state === "trashed")
      read.setAside.push({
        id,
        title,
        reason: state,
        ...(round ? { round } : {}),
      });
    else if (state === "open") read.open.push(withArea);
    else read.closed.push({ ...withArea, state, closedOn: closedOn! });
  }
  return read;
}

export async function readTitles(
  session: ToolCaller,
): Promise<Map<string, string>> {
  const items = await findAllItems(session, {
    types: ["project"],
    status: EVERY_STATUS,
  });
  return new Map(
    items.map(({ id, attributes: { title } }) => [
      id,
      isText(title) ? title : "",
    ]),
  );
}

export async function readCreatedSince(
  session: ToolCaller,
  start: Date,
): Promise<OpenProject[]> {
  const areas = await readAreas(session);
  const areaNames = new Map(areas.map(({ id, name }) => [id, name]));
  const items = await findAllItems(session, {
    types: ["project"],
    status: EVERY_STATUS,
  });
  return items
    .filter(({ attributes }) => {
      const created = attributes["creation-date"];
      if (!isDateTime(created)) return true;
      return Date.parse(created) >= start.getTime();
    })
    .map((item) => toOpenProject(toProjectItem(item), areaNames));
}

export async function readProject(
  session: ToolCaller,
  id: string,
): Promise<ProjectItem | undefined> {
  const items = await findAllItems(session, {
    types: ["project"],
    status: EVERY_STATUS,
    ids: [id],
  });
  const other = items.find((item) => item.id !== id);
  if (other)
    throw new ThingsError(
      `Things returned the project ${other.id} when asked for ${id}.`,
    );
  return items.map(toProjectItem)[0];
}

export async function readAreas(
  session: ToolCaller,
): Promise<{ id: string; name: string }[]> {
  const items = await findAllItems(session, { types: ["area"] });
  return items.map(({ type, id, attributes: { title } }) => {
    if (type !== "area")
      throw new ThingsError(
        `Things returned the ${type} ${id} when asked for areas.`,
      );
    if (!isText(title)) throw lacks(`The area ${id}`, "title");
    return { id, name: title };
  });
}

function toOpenProject(
  { id, title, notes, tags, areaId, round }: ProjectItem,
  areaNames: Map<string, string>,
): OpenProject {
  const area = areaId === null ? null : areaNames.get(areaId);
  if (area === undefined)
    throw new ThingsError(
      `The "area-id" of the project ${id} matches no area in Things.`,
    );
  return { id, title, notes, area, tags, ...(round ? { round } : {}) };
}

function checkFieldsInUse(projects: ThingsItem[]): void {
  const names = new Set(
    projects.flatMap(({ attributes }) => Object.keys(attributes)),
  );
  const unused = USED_BY_SOME_PROJECT.find((name) => !names.has(name));
  if (unused)
    throw new ThingsError(
      `No project in the answer from Things has the field "${unused}", so the answer cannot be trusted.`,
    );
  const [unknown] = [...names].filter((name) => !KNOWN_FIELDS.has(name));
  const missing = OFTEN_UNUSED.find((name) => !names.has(name));
  if (unknown !== undefined && missing)
    throw new ThingsError(
      `No project in the answer from Things has the field "${missing}", and there is a field prjsync does not know, "${unknown}". The two may be the same.`,
    );
}

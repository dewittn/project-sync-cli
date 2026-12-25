import { ThingsError } from "./errors.ts";
import { lacks, type ThingsItem } from "./items.ts";
import type { RoundOf } from "./projects.ts";
import { isObject, isText, isTextList } from "./values.ts";

type State = "open" | "completed" | "canceled" | "repeating" | "trashed";
type Check = (value: unknown) => boolean;

export type ProjectItem = {
  id: string;
  title: string;
  notes: string;
  areaId: string | null;
  tags: string[];
  list: string | undefined;
  state: State;
  closedOn: string | undefined;
  round?: RoundOf;
};

const DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

const isFlag: Check = (value) => typeof value === "boolean";

const FIELDS: Record<string, Check> = {
  title: isText,
  notes: isText,
  "area-id": isText,
  tags: isTextList,
  when: isText,
  repeat: isObject,
  trashed: isFlag,
  completed: isFlag,
  canceled: isFlag,
  "completion-date": isDateTime,
  "repeating-id": isText,
  "creation-date": isDateTime,
};

export function toProjectItem({
  type,
  id,
  attributes,
}: ThingsItem): ProjectItem {
  const owner = `The project ${id}`;
  if (type !== "project")
    throw new ThingsError(
      `Things returned the ${type} ${id} when asked for projects.`,
    );
  for (const [name, isExpected] of Object.entries(FIELDS)) {
    if (attributes[name] !== undefined && !isExpected(attributes[name]))
      throw new ThingsError(
        `${owner} in the answer from Things has an unexpected value in the field "${name}".`,
      );
  }
  const state = stateOf(attributes);
  const completionDate = attributes["completion-date"] as string | undefined;
  if (state === "open" && completionDate)
    throw lacks(owner, 'completed" or "canceled');
  if ((state === "completed" || state === "canceled") && !completionDate)
    throw lacks(owner, "completion-date");
  return {
    id,
    title: (attributes.title as string | undefined) ?? "",
    notes: (attributes.notes as string | undefined) ?? "",
    areaId: (attributes["area-id"] as string | undefined) || null,
    tags: (attributes.tags as string[] | undefined) ?? [],
    list: attributes.when as string | undefined,
    state,
    closedOn: completionDate && toLocalDate(completionDate),
    ...readRound(attributes, state, owner),
  };
}

function readRound(
  attributes: ThingsItem["attributes"],
  state: State,
  owner: string,
): { round?: RoundOf } {
  const of = attributes["repeating-id"] as string | undefined;
  const created = attributes["creation-date"] as string | undefined;
  if (!of || state === "repeating") return {};
  if (created === undefined) throw lacks(owner, "creation-date");
  const closed = attributes["completion-date"] as string | undefined;
  const isClosed = state === "completed" || state === "canceled";
  return {
    round: {
      of,
      createdAt: new Date(created).toISOString(),
      ...(isClosed ? { closedAt: new Date(closed!).toISOString() } : {}),
    },
  };
}

function stateOf(attributes: ThingsItem["attributes"]): State {
  if (attributes.trashed) return "trashed";
  if (attributes.repeat) return "repeating";
  if (attributes.completed) return "completed";
  return attributes.canceled ? "canceled" : "open";
}

export function isDateTime(value: unknown): value is string {
  const day = isText(value) ? DATE_TIME.exec(value)?.[1] : undefined;
  if (!day) return false;
  const time = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(day);
}

function toLocalDate(dateTime: string): string {
  const date = new Date(dateTime);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

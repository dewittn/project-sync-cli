import { toOneLine } from "../agent/one-line.ts";
import type { RecordId } from "../planning/plan.ts";
import { readRecords } from "../planning/records.ts";
import { completedStatus, isClosedStatus } from "../planning/status.ts";
import { isSameText, normalizeTitle } from "../planning/texts.ts";
import type { Prepared } from "../sync/pass.ts";
import type { Change } from "../sync/result.ts";
import { isSameId, textOf } from "../sync/values.ts";

export const PARTS = ["title", "area", "status", "text"] as const;
export type Part = (typeof PARTS)[number];
export type Cell = { now: string; then: string | null };
export type Side = Record<Part, Cell>;
export type ThingsSide = Side & {
  state: "open" | "completed" | "canceled" | "repeating" | "trashed";
  closedOn: string | null;
};
export type Sides = {
  things: ThingsSide | null;
  nocodb: Side | null;
  recordId: RecordId | null;
  differing: Part[];
};

const BETWEEN_AREAS = /\s*,\s*/g;

type About = {
  projectId: string | null;
  recordId: RecordId | null;
  changes: Change[];
};

export function readSides(prepared: Prepared, about: About): Sides {
  const things = readThings(prepared, about);
  const { recordId, changes } = about;
  const record = readRecords(prepared.input, prepared.tools.fields).find(
    ({ ref }) => recordId !== null && isSameId(ref.id, recordId),
  );
  const isNew = changes.some(
    ({ side, action }) => side === "nocodb" && action === "create",
  );
  if (!record && !isNew)
    return { things, nocodb: null, recordId: null, differing: [] };
  const then = nextValues(prepared, about);
  const now = {
    title: record?.ref.title ?? "",
    area: record?.areas.join(", ") ?? "",
    status: record?.ref.status ?? "",
    text: record?.held.notes ?? "",
  };
  const nocodb = toSide(now, then);
  const areas = record?.areas ?? [];
  const differing =
    things && record
      ? PARTS.filter((part) => !isSame(part, things, now, areas))
      : [];
  return { things, nocodb, recordId: record?.ref.id ?? null, differing };
}

function readThings(
  { tools }: Prepared,
  { projectId, changes }: About,
): ThingsSide | null {
  const { open, closed, setAside } = tools.snapshot.things;
  const isIt = ({ id }: { id: string }) => id === projectId;
  const options = new Set(tools.fields.status.options?.map(normalizeTitle));
  const statusIn = (tags: unknown) =>
    (Array.isArray(tags) ? (tags as string[]) : [])
      .filter((tag) => options.has(normalizeTitle(tag)))
      .join(", ");
  const ended = closed.find(isIt);
  const project = open.find(isIt) ?? ended;
  const aside = setAside.find(isIt);
  if (!project && !aside) return null;
  const changed = changes
    .filter(({ side, action }) => side === "things" && action === "update")
    .map((change) => change.new);
  const text = changed.find((one) => "notes" in one)?.notes;
  const tags = changed.find((one) => "tags" in one)?.tags;
  const { title } = (project ?? aside)!;
  const { area = "", notes = "", tags: held = [] } = project ?? {};
  return {
    ...toSide(
      { title, area: area ?? "", status: statusIn(held), text: notes },
      {
        text: text === undefined ? undefined : textOf(text),
        status: tags === undefined ? undefined : statusIn(tags),
      },
    ),
    state: ended?.state ?? aside?.reason ?? "open",
    closedOn: ended?.closedOn ?? null,
  };
}

function nextValues(
  { tools }: Prepared,
  { recordId, changes }: About,
): Partial<Record<Part, string>> {
  const { title, area, status, notes } = tools.fields;
  const next = new Map(
    changes
      .filter(
        (one) =>
          one.side === "nocodb" &&
          (one.action === "create" || isSameId(one.recordId, recordId)),
      )
      .flatMap((one) => Object.entries(one.new)),
  );
  const read = (field?: { title: string }) => {
    const value = field && next.get(field.title);
    if (value === undefined) return undefined;
    return Array.isArray(value) ? value.join(",") : textOf(value);
  };
  return {
    title: read(title),
    area: read(area)?.replace(BETWEEN_AREAS, ", "),
    status: read(status),
    text: read(notes),
  };
}

function toSide(
  now: Record<Part, string>,
  then: Partial<Record<Part, string | undefined>>,
): Side {
  return Object.fromEntries(
    PARTS.map((part) => [part, { now: now[part], then: then[part] ?? null }]),
  ) as Side;
}

function isSame(
  part: Part,
  things: ThingsSide,
  record: Record<Part, string>,
  areas: string[],
): boolean {
  const here = things[part].now;
  const there = record[part];
  switch (part) {
    case "title":
      return normalizeTitle(here) === normalizeTitle(there);
    case "area":
      return toOneLine(here) ? areas.includes(here.trim()) : !areas.length;
    case "status": {
      if (things.state === "completed")
        return there === completedStatus(things.closedOn ?? "");
      if (things.state === "canceled") return isClosedStatus(there || null);
      return normalizeTitle(here) === normalizeTitle(there);
    }
    case "text":
      return isSameText(here, there);
  }
}

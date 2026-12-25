import type { PlanningInput, TableShape } from "../../src/planning/input.ts";
import {
  DEFAULT_MAX_NEW_THINGS_PROJECTS,
  DEFAULT_NEW_ROUND_STATUS,
  DEFAULT_SIMILARITY_THRESHOLD,
} from "../../src/settings/settings.ts";
import type {
  ClosedProject,
  OpenProject,
  ThingsProjects,
} from "../../src/things/projects.ts";
import {
  AREAS,
  type NocoRecord,
  type ThingsProject,
} from "../scenarios/scenarios.ts";

export type PlanningOverrides = Partial<
  Omit<PlanningInput, "things" | "records" | "limits" | "ignored">
> & {
  open?: OpenProject[];
  closed?: ClosedProject[];
  setAside?: ThingsProjects["setAside"];
  areas?: string[];
  records?: Record<string, unknown>[];
  limits?: Partial<PlanningInput["limits"]>;
  ignored?: Partial<PlanningInput["ignored"]>;
};

export const STATUSES = [
  "Potential Projects",
  "Backlog",
  "On Deck",
  "1) Boulders",
  "2) Stones",
  "3) Pebbles",
  "Completed: 2025",
  "Completed: 2026",
  "On Hold",
  "Canceled",
];

export const TABLE: TableShape = {
  title: "Projects",
  primaryKey: "Id",
  fields: [
    { title: "Id", type: "ID" },
    { title: "Project Name", type: "SingleLineText" },
    { title: "Goal", type: "LongText" },
    {
      title: "Area",
      type: "MultiSelect",
      options: ["Personal", "Authoring", "Workshop"],
    },
    { title: "Status", type: "SingleSelect", options: STATUSES },
    { title: "Things UUID", type: "SingleLineText" },
    { title: "Progress Notes", type: "LongText" },
  ],
};

export const FIELD_MAPPINGS = {
  "Project Name": "title",
  "Things UUID": "id",
  Goal: "notes",
  Area: "area",
  Status: "status",
};

export function planningInput({
  open = [],
  closed = [],
  setAside = [],
  areas = [],
  records = [],
  limits,
  ignored,
  ...rest
}: PlanningOverrides = {}): PlanningInput {
  return {
    things: { open, closed, setAside, areas },
    table: TABLE,
    records,
    fieldMappings: FIELD_MAPPINGS,
    lastSynced: [],
    recordsInDoubt: [],
    newRoundStatus: DEFAULT_NEW_ROUND_STATUS,
    ignored: { projects: [], records: [], ...ignored },
    limits: {
      similarityThreshold: DEFAULT_SIMILARITY_THRESHOLD,
      maxNewThingsProjects: DEFAULT_MAX_NEW_THINGS_PROJECTS,
      ...limits,
    },
    ...rest,
  };
}

export function openProject(
  id: string,
  title: string,
  rest: Partial<OpenProject> = {},
): OpenProject {
  return { id, title, notes: "", area: null, tags: [], ...rest };
}

export function closedProject(
  id: string,
  title: string,
  rest: Partial<ClosedProject> = {},
): ClosedProject {
  return {
    ...openProject(id, title),
    state: "completed",
    closedOn: "2026-05-04",
    ...rest,
  };
}

export function tableRecord(
  id: number,
  title: string,
  rest: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    Id: id,
    "Project Name": title,
    Goal: null,
    Area: null,
    Status: "Backlog",
    "Things UUID": null,
    "Progress Notes": null,
    ...rest,
  };
}

export function toThingsProjects(projects: ThingsProject[]): ThingsProjects {
  const things: ThingsProjects = {
    open: [],
    closed: [],
    setAside: [],
    areas: Object.keys(AREAS),
  };
  for (const project of projects) {
    const { id, title, status, completionDate = "" } = project;
    const { notes = "", area = null, tags = [] } = project;
    const round =
      project.roundOf === undefined || project.repeats
        ? {}
        : {
            round: {
              of: project.roundOf,
              createdAt: new Date(project.createdOn!).toISOString(),
            },
          };
    const read = { id, title, notes, area, tags: [...tags], ...round };
    if (project.trashed || project.repeats)
      things.setAside.push({
        id,
        title,
        reason: project.trashed ? "trashed" : "repeating",
        ...round,
      });
    else if (status === "open") things.open.push(read);
    else
      things.closed.push({
        ...read,
        state: status,
        closedOn: completionDate.slice(0, "yyyy-mm-dd".length),
      });
  }
  return things;
}

export function toTableRecords(
  records: NocoRecord[],
): Record<string, unknown>[] {
  return records.map((record, index) =>
    tableRecord(index + 1, record["Project Name"], record),
  );
}

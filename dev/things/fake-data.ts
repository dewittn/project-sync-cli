import {
  AREAS,
  listedProjects,
  TAGS,
  type ThingsProject,
} from "../scenarios/scenarios.ts";
import type { ThingsItem } from "../../src/things/items.ts";

const CREATED = "2026-01-05T08:00:00Z";
const WEEKLY = {
  every: 1,
  unit: "week",
  next: "2027-01-04",
  on: [{ weekday: "monday" }],
};

export type Faults = {
  staleReads?: number;
  silentOn?: string;
  ignoredFields?: string[];
  trimsNotes?: boolean;
  joinsParagraphs?: boolean;
  overrides?: Record<string, unknown>;
  failsAfter?: string;
  reversesItems?: boolean;
  extraIds?: string[];
  answer?: Record<string, unknown>;
  answersOn?: string;
};

export type FakeThingsData = { items: ThingsItem[]; faults?: Faults };

export function buildFakeThingsData(): FakeThingsData {
  return {
    items: [
      ...titledItems("area", AREAS),
      ...titledItems("tag", TAGS),
      ...listedProjects().map(toItem),
    ],
  };
}

export async function writeFakeThingsData(file: string): Promise<void> {
  await Bun.write(file, `${JSON.stringify(buildFakeThingsData(), null, 2)}\n`);
}

function titledItems(
  type: string,
  idsByTitle: Record<string, string>,
): ThingsItem[] {
  return Object.entries(idsByTitle).map(([title, id]) => ({
    type,
    id,
    attributes: { title },
  }));
}

export function toItem(project: ThingsProject): ThingsItem {
  const attributes = {
    title: project.title,
    notes: project.notes,
    "area-id": project.area && AREAS[project.area],
    tags: project.tags,
    when: project.when,
    repeat: project.repeats ? WEEKLY : undefined,
    trashed: project.trashed,
    completed: project.status === "completed" || undefined,
    canceled: project.status === "canceled" || undefined,
    "completion-date": project.completionDate,
    "repeating-id": project.roundOf,
    "creation-date": project.createdOn ?? CREATED,
    "modification-date": project.completionDate ?? CREATED,
  };
  const present = Object.entries(attributes).filter(
    ([, value]) => value !== undefined,
  );
  return {
    type: "project",
    id: project.id,
    attributes: Object.fromEntries(present),
  };
}

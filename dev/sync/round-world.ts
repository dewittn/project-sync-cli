import { expect } from "bun:test";
import type { ThingsItem } from "../../src/things/items.ts";
import { project, withWorld, World } from "./test-sync.ts";

export const TITLE = "Clean the attic";
export const TEMPLATE = project("PTempLate", TITLE, {
  notes: "The note of the template.",
  repeat: { every: 1, unit: "month" },
});

type RoundOptions = {
  notes?: string;
  completedOn?: string;
  canceledOn?: string;
  trashed?: boolean;
  tags?: string[];
  title?: string;
};

export function round(
  month: number,
  {
    notes = "",
    completedOn,
    canceledOn,
    title = TITLE,
    ...rest
  }: RoundOptions = {},
): ThingsItem {
  const closedOn = completedOn ?? canceledOn;
  return project(`Pround${"abcdefghijkLm"[month]}`, title, {
    "repeating-id": TEMPLATE.id,
    "creation-date": `2026-${String(month).padStart(2, "0")}-01T06:00:00Z`,
    notes,
    ...(completedOn ? { completed: true } : {}),
    ...(canceledOn ? { canceled: true } : {}),
    ...(closedOn ? { "completion-date": `${closedOn}T12:00:00Z` } : {}),
    ...rest,
  });
}

export function recordFor(
  item: ThingsItem | null,
  values: Record<string, unknown> = {},
): object {
  return {
    "Project Name": TITLE,
    Status: "On Deck",
    ...(item ? { "Things UUID": item.id } : {}),
    ...values,
  };
}

export async function withRounds(
  rounds: ThingsItem[],
  records: object[],
  work: (world: World) => Promise<void>,
): Promise<void> {
  await withWorld({ projects: [TEMPLATE, ...rounds], records }, work);
}

export function addRound(world: World, item: ThingsItem): void {
  world.things.items.push(structuredClone(item));
}

export function itemOf(world: World, { id }: ThingsItem): ThingsItem {
  return world.things.items.find((one) => one.id === id)!;
}

export function complete(world: World, item: ThingsItem, day: string): void {
  Object.assign(itemOf(world, item).attributes, {
    completed: true,
    "completion-date": `${day}T12:00:00Z`,
  });
}

export async function expectNothingMore(world: World): Promise<void> {
  const before = world.writes();
  const { issues } = await world.sync();
  expect(world.writes()).toBe(before);
  expect(issues.filter(({ kind }) => kind !== "notes_merged")).toEqual([]);
}

export function reopen(world: World, item: ThingsItem): void {
  const { attributes } = itemOf(world, item);
  delete attributes.completed;
  delete attributes["completion-date"];
}

export function failOnce(
  world: World,
  status: number,
  stage: "before" | "after",
): void {
  let isDone = false;
  world.interfere = async (at, { method }) => {
    if (isDone || method !== "PATCH" || at !== stage) return undefined;
    isDone = true;
    return new Response("{}", { status });
  };
}

export async function openWorldWithRounds(): Promise<World> {
  const world = await World.open({
    projects: [
      TEMPLATE,
      round(1, { completedOn: "2026-01-20", notes: "Sweep." }),
      ...OTHERS.map(({ item }) => item),
      round(2, { notes: "Wash the windows." }),
    ],
    records: [
      recordFor(round(1), { Goal: "Sweep.", Status: "Completed: 2026" }),
      ...OTHERS.flatMap(({ record }) => (record ? [record] : [])),
    ],
  });
  return world;
}

const other = (
  name: string,
  id: string,
  title: string,
  attributes: Record<string, unknown>,
) =>
  project(id, title, {
    "repeating-id": project(`Ptemp${name}`, "").id,
    ...attributes,
  });

const FINISHED = other("One", "Pfinished", "Oil the gate", {
  "creation-date": "2026-02-01T06:00:00Z",
  "completion-date": "2026-02-09T12:00:00Z",
  completed: true,
  notes: "Two drops.",
});
const MERGED_BEFORE = other("Two", "PmergedOLd", "Sort the seeds", {
  "creation-date": "2026-02-01T06:00:00Z",
  "completion-date": "2026-02-09T12:00:00Z",
  completed: true,
  notes: "By colour.",
});
const MERGED_NOW = other("Two", "PmergedNew", "Sort the seeds", {
  "creation-date": "2026-03-01T06:00:00Z",
  notes: "By size.",
});
const FIRST_TIME = other("Three", "PfirstTime", "Tune the harp", {
  "creation-date": "2026-03-01T06:00:00Z",
  notes: "Low strings first.",
});
const NEW_RECORD = other("Four", "PnewRecord", "Wax the canoe", {
  "creation-date": "2026-03-01T06:00:00Z",
  notes: "Outside only.",
});
const LATE = other("Five", "PLateOne", "Air the tents", {
  "creation-date": "2026-02-01T06:00:00Z",
  "completion-date": "2026-02-09T12:00:00Z",
  completed: true,
});
const LATE_BEFORE = other("Five", "PLateBefore", "Air the tents", {
  "creation-date": "2026-01-01T06:00:00Z",
  "completion-date": "2026-01-09T12:00:00Z",
  completed: true,
});

const OTHERS: { item: ThingsItem; record?: object }[] = [
  {
    item: FINISHED,
    record: {
      "Project Name": "Oil the gate",
      Status: "2) Stones",
      Goal: "Two drops.",
      "Things UUID": FINISHED.id,
    },
  },
  { item: MERGED_BEFORE },
  {
    item: MERGED_NOW,
    record: {
      "Project Name": "Sort the seeds",
      Status: "Completed: 2026",
      Goal: "Only the beans.",
      "Things UUID": MERGED_BEFORE.id,
    },
  },
  {
    item: FIRST_TIME,
    record: { "Project Name": "Tune the harp", Status: "Canceled" },
  },
  { item: NEW_RECORD },
  { item: LATE_BEFORE },
  {
    item: LATE,
    record: {
      "Project Name": "Air the tents",
      Status: "Backlog",
      "Things UUID": LATE_BEFORE.id,
    },
  },
];

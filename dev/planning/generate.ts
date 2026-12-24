import type { PlanningInput } from "../../src/planning/input.ts";
import {
  closedProject,
  openProject,
  planningInput,
  STATUSES,
  tableRecord,
} from "./planning-data.ts";

export type Random = () => number;

const TITLES = [
  "Build a cedar birdhouse",
  "build a  Cedar birdhouse ",
  "Build a birdhouse",
  "Paint the garden gate",
  "Gate: paint the garden",
  "Build a bird house",
  "Garden shed",
  "Garden shed roof",
  "Pottery round 2",
  "Pottery round 3",
  "Café plans",
  "Cafe\u0301 plans",
  "Straße kehren",
  "STRASSE KEHREN",
  "学习日语",
  "Map the old orchard",
  "Tea",
  "Learn to juggle",
  "Restore the rowing boat",
  "🪁",
  "",
  "  ",
];
const TEXTS = [
  "",
  " \n",
  "Six boards.",
  "Six boards.\n",
  "Six boards and a tin roof.",
  "Six boards.\r\nOne nail.",
  "Six boards.\nOne nail.",
  'Two coats of green. | "quoted", and more',
  "Déjà vu",
  "De\u0301ja\u0300 vu",
  "- one\n- two\n\n🪁",
];
const AREAS = [null, "Personal", "Authoring", "Nowhere", ""];
const RECORD_AREAS = [
  null,
  "",
  "Personal",
  "Authoring",
  "Personal,Authoring",
  "Workshop,Authoring",
];
const TAG_SETS = [
  [],
  ["Backlog"],
  ["backlog", "Outdoors"],
  ["Outdoors", "2) Stones", "Backlog"],
  ["Canceled"],
];
const IDS = ["Pa", "Pb", "Pc", "Pd", "Pe", "Pf", "Pg", "Ph"];

export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function shuffle<T>(items: T[], random: Random): T[] {
  return items
    .map((item) => ({ item, place: random() }))
    .toSorted((a, b) => a.place - b.place)
    .map(({ item }) => item);
}

export function generateInput(random: Random): PlanningInput {
  const pick = <T>(items: readonly T[]) =>
    items[Math.floor(random() * items.length)]!;
  const some = (most: number) => Math.floor(random() * (most + 1));
  const [openIds, closedIds, asideIds] = [
    IDS.slice(0, some(4)),
    IDS.slice(4, 4 + some(2)),
    IDS.slice(6, 6 + some(1)),
  ];
  const uuids = [...IDS, ...IDS.slice(0, 4), "Gone", " Pa ", "pa"];
  const records = Array.from({ length: some(6) }, (_, index) =>
    tableRecord(index + 1, pick(TITLES), {
      Goal: pick([null, ...TEXTS]),
      Area: pick(RECORD_AREAS),
      Status: pick([null, "", ...STATUSES]),
      "Things UUID": random() < 0.5 ? pick([null, ""]) : pick(uuids),
    }),
  );
  return planningInput({
    open: openIds.map((id) =>
      openProject(id, pick(TITLES), {
        notes: pick(TEXTS),
        area: pick(AREAS),
        tags: pick(TAG_SETS),
      }),
    ),
    closed: closedIds.map((id) =>
      closedProject(id, pick(TITLES), {
        state: pick(["completed", "canceled"]),
        closedOn: pick(["2024-12-31", "2026-01-01"]),
      }),
    ),
    setAside: asideIds.map((id) => ({
      id,
      title: pick(TITLES),
      reason: pick(["repeating", "trashed"]),
    })),
    areas: ["Personal", "Authoring", "Nowhere"],
    records,
    lastSynced: records.flatMap(({ Id, Goal }) =>
      openIds
        .filter(() => random() < 0.4)
        .map((projectId) => ({
          projectId,
          recordId: Id as number,
          note: pick([String(Goal ?? ""), ...TEXTS]),
          goal: pick([String(Goal ?? ""), ...TEXTS]),
        })),
    ),
    ignored: {
      projects: IDS.filter(() => random() < 0.1),
      records: records
        .filter(() => random() < 0.1)
        .map(({ Id }) => Id as number),
    },
    limits: { maxNewThingsProjects: pick([0, 1, 5]) },
  });
}

import type { PlanningInput } from "../../src/planning/input.ts";
import type { ThingsItem } from "../../src/things/items.ts";
import type { RoundOf } from "../../src/things/projects.ts";
import { AREAS } from "../scenarios/scenarios.ts";
import { type FakeThingsData } from "../things/fake-data.ts";
import { project, World } from "./test-sync.ts";

const NOWHERE = "Ar3aNowhereqWeRtYuPaSd";
const AREA_IDS: Record<string, string> = { ...AREAS, Nowhere: NOWHERE };
const CLOSED_AT = "T12:00:00Z";
const GENERATED_ID = /\b[Pp][a-h]\b/;

const toId = (short: string) =>
  short.replace(GENERATED_ID, (id) => project(id, "").id);

export async function openGeneratedWorld(
  { things, records, lastSynced, ignored, limits }: PlanningInput,
  { isTrial = false }: { isTrial?: boolean } = {},
): Promise<World> {
  const world = await World.open({
    projects: [
      ...things.open.map(({ id, title, notes, area, tags, round }) =>
        toItem(id, title, {
          ...roundFields(round),
          ...(notes ? { notes } : {}),
          ...(area ? { "area-id": AREA_IDS[area] } : {}),
          ...(tags.length ? { tags: tags.map(asInThings) } : {}),
        }),
      ),
      ...things.closed.map(({ id, title, notes, state, closedOn, round }) =>
        toItem(id, title, {
          ...roundFields(round),
          ...(round && notes ? { notes } : {}),
          [state]: true,
          "completion-date": closedOn + CLOSED_AT,
        }),
      ),
      ...things.setAside.map(({ id, title, reason, round }) =>
        toItem(
          id,
          title,
          reason === "trashed"
            ? { trashed: true, ...roundFields(round) }
            : { repeat: { every: 1, unit: "week" } },
        ),
      ),
    ],
    things: addArea,
    isTrial,
    records: records.map(
      ({ Id: _id, "Progress Notes": _progress, ...record }) => ({
        ...record,
        "Things UUID":
          record["Things UUID"] && toId(String(record["Things UUID"])),
      }),
    ),
    decisions: [
      "## Ignored projects",
      ...ignored.projects.map((id) => `- ${toId(id)}`),
      "## Ignored records",
      ...ignored.records.map((id) => `- ${id}`),
    ].join("\n"),
    maxNewThingsProjects: limits.maxNewThingsProjects,
  });
  const { tableId } = world.nocodb;
  const lines = lastSynced.map((pair) => ({
    ...pair,
    projectId: toId(pair.projectId),
    table: tableId,
  }));
  world.files.set(
    isTrial ? "trial/synced-texts.jsonl" : "synced-texts.jsonl",
    lines.map((line) => `${JSON.stringify(line)}\n`).join(""),
  );
  return world;
}

const asInThings = (tag: string) => (tag === "backlog" ? "Backlog" : tag);

function roundFields(round?: RoundOf): object {
  if (!round) return {};
  return { "repeating-id": round.of, "creation-date": round.createdAt };
}

function toItem(id: string, title: string, attributes: object): ThingsItem {
  const item = project(id, title);
  return { ...item, attributes: { ...item.attributes, ...attributes } };
}

function addArea({ items }: FakeThingsData): void {
  items.push({ type: "area", id: NOWHERE, attributes: { title: "Nowhere" } });
}

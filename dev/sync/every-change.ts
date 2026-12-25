import { cleanText } from "../../src/planning/texts.ts";
import { project, World } from "./test-sync.ts";

export const IDS = {
  twoTexts: "PtwoTexts",
  linked: "PLinked",
  newRecord: "PnewRecord",
  noteEdited: "PnoteEdited",
  goalEdited: "PgoaLEdited",
  noStatus: "PnoStatus",
};

const idOf = (name: keyof typeof IDS) => project(IDS[name], "").id;

const PROJECTS = [
  project(IDS.twoTexts, "Build a stone wall", {
    notes: "Dry stone, no mortar.",
    area: "Authoring",
    tags: ["Backlog", "Outdoors"],
  }),
  project(IDS.linked, "Bake rye bread", { notes: "Start the evening before." }),
  project(IDS.newRecord, "Learn the banjo", {
    notes: "Five strings.\nOne thumb.",
    area: "Personal",
  }),
  project(IDS.noteEdited, "Repair the clock", {
    notes: "New spring and new hands.",
    tags: ["On Deck"],
  }),
  project(IDS.goalEdited, "Sew a tent", {
    notes: "Two poles.",
    tags: ["Backlog"],
  }),
  project(IDS.noStatus, "Dig a pond", { tags: ["Backlog", "Outdoors"] }),
];

const RECORDS = [
  {
    "Project Name": "A wall",
    Goal: "Waist high.",
    Area: "Personal",
    Status: "On Deck",
    "Things UUID": idOf("twoTexts"),
  },
  {
    "Project Name": "Bake rye bread",
    Goal: "Four loaves.",
    Status: "Backlog",
  },
  {
    "Project Name": "Repair the clock",
    Goal: "New spring.",
    Status: "On Deck",
    "Things UUID": idOf("noteEdited"),
  },
  {
    "Project Name": "Sew a tent",
    Goal: "Two poles and a groundsheet.",
    Status: "Backlog",
    "Things UUID": idOf("goalEdited"),
  },
  { "Project Name": "Dig a pond", "Things UUID": idOf("noStatus") },
  {
    "Project Name": "Fold paper swans",
    Goal: "White paper only.",
    Area: "Personal",
    Status: "2) Stones",
  },
  { "Project Name": "Visit seven bridges", Status: "Backlog" },
];

const SYNCED = [
  {
    projectId: idOf("noteEdited"),
    recordId: 3,
    note: "New spring.",
    goal: "New spring.",
  },
  {
    projectId: idOf("goalEdited"),
    recordId: 4,
    note: "Two poles.",
    goal: "Two poles.",
  },
];

type Kind = { isTrial?: boolean; after?: World };

export async function openWorldWithEveryChange(
  kind: Kind = {},
): Promise<World> {
  const world = await World.open({
    projects: PROJECTS,
    records: RECORDS,
    ...kind,
  });
  const { tableId } = world.nocodb;
  const lines = SYNCED.map((pair) =>
    JSON.stringify({ runId: "before", table: tableId, ...pair }),
  );
  if (kind.after) return world;
  world.files.set(
    world.isTrial ? "trial/synced-texts.jsonl" : "synced-texts.jsonl",
    `${lines.join("\n")}\n`,
  );
  return world;
}

export async function describeWorld(world: World) {
  const rows = await world.rows();
  const nameOf = new Map(
    world.things.items.map(({ id, attributes }) => [id, attributes.title]),
  );
  const text = (value: unknown) => cleanText((value as string | null) ?? "");
  return {
    records: rows
      .map(({ Id: _id, CreatedAt: _made, UpdatedAt: _changed, ...row }) => ({
        ...row,
        Goal: text(row.Goal),
        "Things UUID": nameOf.get(String(row["Things UUID"])) ?? null,
      }))
      .toSorted(byText),
    projects: world.things.items
      .filter(
        ({ type, attributes }) => type === "project" && !attributes.trashed,
      )
      .map(({ attributes }) => ({
        title: attributes.title,
        notes: text(attributes.notes),
        area: attributes["area-id"] ?? null,
        when: attributes.when,
        tags: ((attributes.tags ?? []) as string[]).toSorted(),
      }))
      .toSorted(byText),
  };
}

function byText(one: object, other: object): number {
  return JSON.stringify(one) < JSON.stringify(other) ? -1 : 1;
}

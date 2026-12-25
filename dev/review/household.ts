import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FieldDefinition } from "../definitions/definitions.ts";
import { type SyncCli, withSyncCli } from "../cli/sync-cli.ts";
import { fillThings, project, SYNC_FIELDS } from "../sync/test-sync.ts";
import {
  buildFakeThingsData,
  type FakeThingsData,
} from "../things/fake-data.ts";

const AREAS = {
  Home: "Ar3aHomeqWeRtYuPaSdFgH",
  Family: "Ar3aFamiLyqWeRtYuPaSdF",
  Garden: "Ar3aGardenqWeRtYuPaSdF",
};
const GONE = "PgoneFromThings".padEnd(22, "x");
const QUESTION =
  "Is the 2025 trip a project of its own, or did you rename it to this one?";

const FIELDS: FieldDefinition[] = SYNC_FIELDS.map((field) =>
  field.title === "Area"
    ? { ...field, options: Object.keys(AREAS).map((title) => ({ title })) }
    : field,
);

const KITCHEN_NOTE = `Budget: 8,500 in total, 1,200 of it for the oven.

Ask three joiners for a price before the end of March.
Measure the wall by the window again, the plan says 3.42 m.
Keep the old table, sand it and oil it.

Order of work:
- empty the cupboards into the cellar
- take out the old counter
- new sockets, two by the window
- plaster and paint
- floor last, when the paint is dry

The electrician can only come on Fridays.`;
const KITCHEN_GOAL = `A kitchen we can all sit in by the summer.

Light grey fronts, oak counter, no handles.
The oven stays on the left side.
Delivery takes six weeks, so order by the end of April.
Borrow the camping stove for the weeks without water.`;

const PROJECTS = [
  at("Garden", "Pfence", "Repair the garden fence", "Four posts are rotten."),
  at("Home", "Pbicycle", "Build a bike shed", "Room for four bicycles."),
  at("Family", "Phiking", "Hiking trip in the Dolomites", "Five days, huts."),
  at("Family", "Pbirthday", "Plan the 70th birthday party", "About 40 guests."),
  at("Home", "Pphotos", "Sort the family photos", "Start with the blue box."),
  at("Home", "Pkitchen", "Renovate the kitchen", KITCHEN_NOTE),
  at("Home", "Phallway", "Paint the hallway", "Warm white.", {
    completed: true,
    "completion-date": "2026-03-01T12:00:00Z",
  }),
  at("Garden", "Pcompost", "Build a compost bin", "Behind the shed."),
  at("Garden", "Pbeds", "Raised beds for vegetables", "Three, larch wood."),
  at("Home", "PceLLar", "Clear out the cellar", "Book the van."),
  at("Family", "Precipes", "Write down the family recipes", "Soups first."),
];

const RECORDS = [
  record("Fix the garden fence", "Done before the dog arrives.", "On Deck"),
  record("Paint the garden fence", "", "Backlog", "Garden"),
  record("Bike shed", "", "Backlog"),
  record("Hiking trip in the Alps 2025", "Hut to hut.", "Completed: 2025"),
  record("Hiking trip, Dolomites", "", "On Deck", "Family"),
  record("Plan the 70th birthday party", "Book the hall.", "On Deck", "Family"),
  record("Plan the 70th birthday party", "", "Backlog"),
  record(
    "Sort the family photos",
    "Scan the best hundred.",
    "Backlog",
    "Home",
    GONE,
  ),
  linked("Renovate the kitchen", "Pkitchen", KITCHEN_GOAL, "1) Boulders"),
  linked("Paint the hallway", "Phallway", "Warm white.", "On Deck"),
  linked("Build a compost bin", "Pcompost", "Behind the shed.", "Backlog"),
  linked(
    "Raised beds for vegetables",
    "Pbeds",
    "Three, larch wood.",
    "On Deck",
  ),
  linked("Clear out the cellar", "PceLLar", "Book the van.", "3) Pebbles"),
  linked(
    "Write down the family recipes",
    "Precipes",
    "Soups first.",
    "Backlog",
  ),
  record("Insulate the attic", "", "Completed: 2025", "Home"),
  record("Learn to bake sourdough", "", "Canceled", "Family"),
];

export async function withHousehold(
  work: (cli: SyncCli) => Promise<void>,
): Promise<void> {
  await withSyncCli(
    async (cli) => {
      await writeFile(cli.thingsFile, JSON.stringify(buildHousehold()));
      const { exitCode, stderr } = await cli.run(["sync"]);
      if (exitCode) throw new Error(stderr);
      await leaveQuestion(cli);
      await work(cli);
    },
    { records: RECORDS, fields: FIELDS },
  );
}

function buildHousehold(): FakeThingsData {
  const data = buildFakeThingsData();
  fillThings(data, PROJECTS);
  data.items.push(
    ...Object.entries(AREAS).map(([title, id]) => ({
      type: "area",
      id,
      attributes: { title },
    })),
  );
  return data;
}

async function leaveQuestion({ run, testHome }: SyncCli): Promise<void> {
  const text = await readFile(join(testHome, "issue-ids.jsonl"), "utf8");
  const named = text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { id?: string; key?: string })
    .find(({ key }) => key?.includes("Phiking"));
  if (!named?.id) throw new Error("The hiking trip is not open.");
  await run(["sync", "--agent"]);
  await run(["resolve", named.id, "--agent"]);
  const { exitCode, stdout, stderr } = await run([
    "resolve",
    named.id,
    "--defer",
    QUESTION,
    "--agent",
  ]);
  if (exitCode || stdout.startsWith("Nothing was changed"))
    throw new Error(stdout + stderr);
}

function at(
  area: keyof typeof AREAS,
  id: string,
  title: string,
  notes: string,
  more: object = {},
) {
  return project(id, title, { "area-id": AREAS[area], notes, ...more });
}

function record(
  title: string,
  goal: string,
  status: string,
  area = "",
  uuid = "",
) {
  return {
    "Project Name": title,
    Goal: goal,
    Status: status,
    ...(area ? { Area: area } : {}),
    ...(uuid ? { "Things UUID": uuid } : {}),
  };
}

function linked(title: string, id: string, goal: string, status: string) {
  return record(title, goal, status, "", project(id, "").id);
}

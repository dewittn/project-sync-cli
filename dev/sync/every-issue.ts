import type { ThingsItem } from "../../src/things/items.ts";
import type { FakeThingsData } from "../things/fake-data.ts";
import { project, World } from "./test-sync.ts";

const NOWHERE = "Ar3aNowhereqWeRtYuPaSd";
const OUTSIDER = "PoutsideThings".padEnd(22, "x");

export const NAMES = {
  unmatched: "Repaint the rowing boat",
  similar: "Repaint a rowing boat hull",
  ambiguous: "Tune the zither",
  conflict: "Carve a whistle",
  doubled: "Bind a notebook",
  completed: "Plant the hedge",
  invalid: "Weave a basket",
  merged: "Fold paper swans",
  failing: "Mend the kite",
  unclear: "Visit seven bridges",
} as const;

export const ID_OF = {
  completed: project("Pcompleted", "").id,
  doubled: project("PdoubLed", "").id,
  merged: project("Pmerged", "").id,
  failing: project("PfaiLing", "").id,
  untouched: project("Puntouched", "").id,
};

export const OLD_CONFLICT = {
  "Project Name": NAMES.conflict,
  Goal: "Elder wood, six holes.",
  Area: "Personal",
  Status: "Backlog",
  "Things UUID": OUTSIDER,
};

export const PROJECTS: ThingsItem[] = [
  project("Punmatched", NAMES.unmatched, { notes: "Blue, two coats." }),
  project("Pambiguous", NAMES.ambiguous),
  project("PconfLict", NAMES.conflict, { notes: "For the market." }),
  project("PdoubLed", NAMES.doubled),
  project("Pcompleted", NAMES.completed, {
    completed: true,
    "completion-date": "2026-03-01T12:00:00Z",
  }),
  project("PinvaLid", NAMES.invalid, { "area-id": NOWHERE }),
  project("Pmerged", NAMES.merged, { notes: "White paper, 12 pieces." }),
  project("PfaiLing", NAMES.failing, { notes: "New tail." }),
  project("Puntouched", "Dig a pond", { notes: "Two feet deep." }),
];

export const RECORDS = [
  { "Project Name": NAMES.similar, Goal: "Sand first.", Status: "Backlog" },
  { "Project Name": NAMES.ambiguous, Goal: "Low strings.", Status: "Backlog" },
  { "Project Name": NAMES.ambiguous, Goal: "High strings.", Status: "On Deck" },
  OLD_CONFLICT,
  {
    "Project Name": NAMES.doubled,
    Status: "Backlog",
    "Things UUID": ID_OF.doubled,
  },
  {
    "Project Name": "Bind a second notebook",
    Status: "Backlog",
    "Things UUID": ID_OF.doubled,
  },
  {
    "Project Name": NAMES.completed,
    Status: "On Deck",
    "Things UUID": ID_OF.completed,
  },
  {
    "Project Name": NAMES.merged,
    Goal: "Hang them from the Ceiling.",
    Status: "Backlog",
    "Things UUID": ID_OF.merged,
  },
  {
    "Project Name": NAMES.failing,
    Goal: "",
    Status: "Backlog",
    "Things UUID": ID_OF.failing,
  },
  {
    "Project Name": "Dig a pond",
    Goal: "Two feet deep.",
    Status: "Backlog",
    "Things UUID": ID_OF.untouched,
  },
];

const FAILING_RECORD = 9;

export async function openWorldWithEveryIssue({
  isUnclear = false,
  isFailing = true,
  isTrial = false,
} = {}): Promise<World> {
  const world = await World.open({
    projects: PROJECTS,
    records: isUnclear
      ? [...RECORDS, { "Project Name": NAMES.unclear, Status: "Backlog" }]
      : RECORDS,
    things: addNowhere,
    isTrial,
  });
  if (isFailing) refuseWrites(world);
  if (isUnclear) await leaveUnclear(world);
  return world;
}

export function refuseWrites(world: World): void {
  world.interfere = async (stage, { method, body }) => {
    if (stage === "before" && method === "PATCH" && isAbout(body))
      return Response.json({ msg: "refused" }, { status: 400 });
  };
}

function isAbout(body: unknown): boolean {
  return [body]
    .flat()
    .some((row) => (row as { Id?: unknown } | null)?.Id === FAILING_RECORD);
}

async function leaveUnclear(world: World): Promise<void> {
  world.things.breakOn = ({ items }) =>
    (items as { operation?: string }[]).some(
      ({ operation }) => operation === "create",
    )
      ? "No answer."
      : undefined;
  await world.sync();
  world.things.breakOn = () => undefined;
  const made = world.things.project(NAMES.unclear);
  if (!made) throw new Error("No project was made.");
  made.attributes.title = "Cross seven rivers";
}

export function addNowhere({ items }: FakeThingsData): void {
  items.push({ type: "area", id: NOWHERE, attributes: { title: "Nowhere" } });
}

import type { PlanningInput } from "../../src/planning/input.ts";
import type { TableRecord } from "../../src/nocodb/table.ts";
import { generateInput, type Random } from "../planning/generate.ts";
import { generateRounds } from "../planning/generate-rounds.ts";
import { STATUSES, tableRecord } from "../planning/planning-data.ts";
import { openGeneratedWorld } from "../sync/generated-world.ts";
import type { World } from "../sync/test-sync.ts";

type Trouble = "none" | "a failed write" | "an unclear creation";

const TROUBLES: Trouble[] = [
  "none",
  "none",
  "a failed write",
  "an unclear creation",
];
const NO_OPTION_YET = "Next up";
const DAY = "2026-04-02T12:00:00Z";
const TEXTS = [
  "",
  "Oil the hinges.",
  "Six boards.\nTwo hinges.",
  "Tin roof.",
  "- Six boards.\n    - Two hinges.\n    - Tin roof.",
  "- Six boards.\n- Two hinges.\n- Tin roof.",
  "- Six boards.\n\n\n- Two hinges.\n\n- Tin roof.",
];
const RENAMED = [
  (title: string) => title,
  (title: string) => `${title} again`,
  (title: string) => title.split(" ").slice(1).join(" ") || title,
];

export async function openWorldWithQuestions(random: Random): Promise<World> {
  const input = addQuestions(generateInput(random), random);
  const world = await openGeneratedWorld(input);
  const trouble = pick(TROUBLES, random);
  await makeTrouble(world, trouble);
  if (trouble !== "a failed write") await world.sync();
  return world;
}

export async function openWorldWithRoundQuestions(
  random: Random,
): Promise<World> {
  const input = addQuestions(generateRounds(random), random);
  const world = await openGeneratedWorld(input);
  if (random() < 0.7) await world.sync();
  if (random() < 0.4) world.newRoundStatus = NO_OPTION_YET;
  if (random() < 0.6) await loseAnswers(world, random);
  await world.sync();
  return world;
}

export async function correctAll({ nocodb, things }: World): Promise<void> {
  const tag = {
    type: "tag",
    id: "NextUp",
    attributes: { title: NO_OPTION_YET },
  };
  if (!things.items.some(({ id }) => id === tag.id)) things.items.push(tag);
  await nocodb.addOption("Area", "Nowhere");
  await nocodb.addOption("Status", NO_OPTION_YET);
}

export async function changeSomething(
  world: World,
  random: Random,
): Promise<void> {
  const rows = await world.rows();
  const projects = projectsIn(world);
  const project = projects.length ? pick(projects, random) : undefined;
  if (rows.length && random() < 0.6) {
    const change = pick(
      [
        { Goal: "Somebody else wrote this." },
        { Status: pick(STATUSES, random) },
        { Area: "Workshop" },
        { "Project Name": "Somebody renamed it" },
        { "Things UUID": "" },
      ],
      random,
    );
    await world.patch(pick(rows, random).Id, change);
  } else if (project)
    Object.assign(
      project.attributes,
      pick(
        [
          { notes: "Somebody else noted this." },
          { title: "Somebody renamed it" },
          { tags: ["On Hold"] },
          { trashed: true },
        ],
        random,
      ),
    );
}

export function pick<T>(items: readonly T[], random: Random): T {
  return items[Math.floor(random() * items.length)]!;
}

function addQuestions(input: PlanningInput, random: Random): PlanningInput {
  const { things, records } = input;
  const open = things.open.map((project) => ({
    ...project,
    title: project.title.trim() || "Oil the gate",
    area: random() < 0.8 ? "Personal" : project.area,
    notes: random() < 0.6 ? pick(TEXTS, random) : project.notes,
  }));
  const next = () => records.length + added.length + 1;
  const added: TableRecord[] = [];
  const add = (title: string, uuid: string) =>
    added.push(
      tableRecord(next(), title, {
        Goal: pick(TEXTS, random),
        Area: pick(["", "Personal", "Workshop"], random),
        Status: pick(["Backlog", "On Deck", "On Hold"], random),
        "Things UUID": uuid,
      }),
    );
  for (const { id, title } of open) {
    if (random() < 0.6) add(pick(RENAMED, random)(title), "");
    if (random() < 0.3) add(title, pick(["", id, "Gone"], random));
  }
  for (const { id, title } of things.closed) if (random() < 0.5) add(title, id);
  return {
    ...input,
    things: { ...things, open },
    records: [...records, ...added],
  };
}

function projectsIn({ things }: World) {
  return things.items.filter(({ type }) => type === "project");
}

async function makeTrouble(world: World, trouble: Trouble): Promise<void> {
  if (trouble === "none") return;
  if (trouble === "a failed write")
    world.interfere = async (stage, { method }) =>
      stage === "before" && method === "PATCH"
        ? Response.json({ msg: "refused" }, { status: 400 })
        : undefined;
  else
    world.things.breakOn = ({ items }) =>
      (items as { operation?: string }[]).some(
        ({ operation }) => operation === "create",
      )
        ? "No answer."
        : undefined;
  const known = new Set(projectsIn(world).map(({ id }) => id));
  await world.sync();
  world.interfere = async () => {};
  world.things.breakOn = () => undefined;
  if (trouble === "a failed write") return;
  for (const { id, attributes } of projectsIn(world))
    if (!known.has(id)) attributes.title = `${String(attributes.title)}, mine`;
}

async function loseAnswers(world: World, random: Random): Promise<void> {
  for (const { attributes } of projectsIn(world))
    if (attributes["repeating-id"] && random() < 0.6)
      Object.assign(
        attributes,
        random() < 0.7
          ? { completed: true, "completion-date": DAY }
          : { trashed: true },
      );
  const status = pick([400, 500], random);
  world.interfere = async (stage, { method }) =>
    stage === "before" && method === "PATCH"
      ? new Response("{}", { status })
      : undefined;
  await world.sync();
  world.interfere = async () => {};
  for (const { Id } of await world.rows())
    if (random() < 0.7) await world.patch(Id, { Status: "2) Stones" });
}

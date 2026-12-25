import { expect, test } from "bun:test";
import {
  commandWith,
  fillIn,
  idOfKind,
  showIssue,
} from "../../dev/sync/agent-session.ts";
import {
  ID_OF,
  openWorldWithEveryIssue,
  PROJECTS,
} from "../../dev/sync/every-issue.ts";
import { type World, withWorld } from "../../dev/sync/test-sync.ts";

const OWN = "STOP. I will look at this myself.";
const PROJECT = "Punmatched".padEnd(22, "x");
const KEY = `unmatched_project:${PROJECT}`;
const DROPPED =
  "The reason is that the owner has written about it in the decisions file since it was chosen, and that comes first.";

type Case = [name: string, kind: string, option: string, line: string];

const CASES: Case[] = [
  [
    "The owner defers it in the meantime",
    "unmatched_project",
    "--link 1",
    `## Deferred issues\n- ${KEY} | ${OWN}`,
  ],
  [
    "The owner ignores the project in the meantime",
    "unmatched_project",
    "--link 1",
    `## Ignored projects\n- ${PROJECT} | ${OWN}`,
  ],
  [
    "The owner ignores the record in the meantime",
    "unmatched_project",
    "--link 1",
    `## Ignored records\n- 1 | ${OWN}`,
  ],
  [
    "The owner ignores the record of a proposed status in the meantime",
    "project_completed",
    "--set-status",
    `## Ignored records\n- 7 | ${OWN}`,
  ],
  [
    "The owner defers it with another question than the agent",
    "unmatched_project",
    "--defer",
    `## Deferred issues\n- ${KEY} | ${OWN}`,
  ],
  [
    "The owner defers what the agent ignored",
    "unmatched_project",
    "--ignore",
    `## Deferred issues\n- ${KEY} | ${OWN}`,
  ],
  [
    "The owner ignores the project of a text",
    "notes_merged",
    "--text",
    `## Ignored projects\n- ${ID_OF.merged} | ${OWN}`,
  ],
];

async function interrupt(
  world: World,
  kind: string,
  option: string,
): Promise<string[]> {
  await world.syncAsAgent();
  const shown = await showIssue(world, kind);
  const args = fillIn(commandWith(shown, option), "The same thing");
  await world.killAfterChoosing(args);
  return args;
}

const NEXT = ["sync", "resolve"].flatMap((how) =>
  CASES.map((one) => [how, ...one] as const),
);

test.each(NEXT)(
  "Then %s runs. %s: a choice of %s with %s is not carried out, and the owner's line stays",
  async (how, _name, kind, option, line) => {
    const world = await openWorldWithEveryIssue();
    const args = await interrupt(world, kind, option);
    world.decisions = line;
    const { decisions } = world;
    const before = await world.rows();
    const reply =
      how === "sync" ? await world.syncAsAgent() : await world.resolve(args);
    expect(reply).toContain("Not carried out: ");
    expect(reply).toContain(`Nothing was changed for it. ${DROPPED}`);
    expect(world.decisions).toBe(decisions);
    expect(await world.rows()).toEqual(before);
    expect(await world.report()).toContain(DROPPED);
    await world.nocodb.close();
  },
);

test("The owner marks a merge as reviewed while a tidied text waits: the text is not written", async () => {
  const world = await openWorldWithEveryIssue();
  await world.syncAsAgent();
  const shown = await showIssue(world, "notes_merged");
  const args = fillIn(commandWith(shown, "--text"), "Paper.");
  const [key] = [...world.lines("issues.jsonl")]
    .map((entry) => (entry as { issue: { key: string } }).issue.key)
    .filter((one) => one.startsWith("notes_merged:"));
  await world.killAfterChoosing(args);
  world.decisions = `## Reviewed merges\n- ${key} | ${OWN}`;
  const { decisions } = world;
  const before = await world.rows();
  expect(await world.syncAsAgent()).toContain(DROPPED);
  expect(world.decisions).toBe(decisions);
  expect(await world.rows()).toEqual(before);
  await world.nocodb.close();
});

test("A person settles a deferred issue, is interrupted and changes the question: the new question stays", async () => {
  await withWorld(
    {
      projects: PROJECTS.filter(({ id }) => id === PROJECT),
      records: [{ "Project Name": "Repaint a rowing boat hull" }],
      decisions: `## Deferred issues\n- ${KEY} | Is it?`,
    },
    async (world) => {
      await world.syncAsAgent();
      const id = idOfKind(world, "unmatched_project");
      await world.resolve([id], { by: "person" });
      const args = [id, "--link", "1", "--reason", "It is"];
      const line = `## Deferred issues\n- ${KEY} | ${OWN}`;
      await world.killAfterChoosing(args, "person");
      world.decisions = line;
      const reply = await world.resolve(args, { by: "person" });
      expect(reply).toContain(DROPPED);
      expect(world.decisions).toContain(line);
    },
  );
});

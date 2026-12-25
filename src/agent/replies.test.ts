import { expect, test } from "bun:test";
import {
  commandsIn,
  commandWith,
  fillIn,
  idOfKind,
  showIssue,
} from "../../dev/sync/agent-session.ts";
import { NAMES, openWorldWithEveryIssue } from "../../dev/sync/every-issue.ts";
import { project, type World, withWorld } from "../../dev/sync/test-sync.ts";
import { type Reply, renderReply } from "./render-reply.ts";
import { replyToDryRun } from "./replies.ts";

const COLOUR_CODES = ["\u001b", "\u009b"];
const SETTLED_BY = [
  "--link 1 ",
  "--link 5 ",
  "--link 3 ",
  "--link 4 ",
  "--set-status",
  "--text",
  "--retry",
  "--defer",
];

function leavesOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "number") return [String(value)];
  return value ? Object.values(value).flatMap(leavesOf) : [];
}

function plain(text: string): string {
  return text.replaceAll("\\", "").replaceAll(/[\s>]+/g, " ");
}

function expectSameInBothForms(reply: Reply): void {
  const markdown = renderReply(reply, "markdown");
  const json = renderReply(reply, "json");
  const read = JSON.parse(json) as Reply;
  expect(renderReply(read, "markdown")).toBe(markdown);
  const held = plain(markdown);
  for (const leaf of leavesOf(read)) expect(held).toContain(plain(leaf).trim());
  for (const form of [markdown, json, ...leavesOf(read)])
    for (const code of COLOUR_CODES) expect(form).not.toContain(code);
}

async function settleAll(world: World): Promise<string> {
  let reply = await world.syncAsAgent();
  for (let turn = 0; commandsIn(reply).length; turn++) {
    if (turn > 30) throw new Error("The session doesn't end.");
    const commands = commandsIn(reply);
    const option = SETTLED_BY.find((one) =>
      commands.some((command) => `${command} `.includes(one)),
    )!;
    reply = await world.resolve(
      fillIn(commandWith(reply, option.trim()), "It says so, more or less"),
    );
  }
  return reply;
}

test.each([false, true])(
  "The last issue is settled, with an unclear creation %p: the reply says so and prints the report. The JSON form holds what the Markdown form holds, in every reply of the session",
  async (isUnclear) => {
    const world = await openWorldWithEveryIssue({ isUnclear });
    await world.syncAsAgent();
    const id = idOfKind(world, "unmatched_project");
    await world.resolve([id]);
    await world.resolve([id, "--link", "77", "--reason", "No"]);
    await world.resolve(["i99"]);
    await world.patch(1, { Goal: 'Sand \u001b[31mtwice "please"\u202e.' });
    await world.resolve([id, "--create", "--reason", "It is new"]);
    const last = await settleAll(world);
    expect(last).toContain("No open issue is left.\n");
    expect(last).toContain("\n# prjsync report\n");
    expect(world.replies.length).toBeGreaterThan(12);
    world.replies.forEach(expectSameInBothForms);
    const { records } = await world.parts();
    expectSameInBothForms(replyToDryRun(await world.plan(), records));
    await world.nocodb.close();
  },
);

test("Issues are open: the reply ends with the commands allowed for the first one, and no others", async () => {
  const world = await openWorldWithEveryIssue();
  const reply = await world.syncAsAgent();
  const commands = commandsIn(reply);
  expect(reply.endsWith(commands.join("\n"))).toBe(true);
  const [id] = reply.match(/(?<=## Issue )i\d+/)!;
  for (const command of commands)
    expect(command).toStartWith(`prjsync resolve ${id} --agent --`);
  expect(reply.match(/^prjsync /gm)).toHaveLength(commands.length);
  expect(reply.match(/^## Issue /gm)).toHaveLength(1);
  await world.nocodb.close();
});

test("The session was interrupted: the same command again shows the first issue still open", async () => {
  const world = await openWorldWithEveryIssue();
  const first = await world.syncAsAgent();
  const next = await world.resolve(
    fillIn(commandWith(first, "--defer"), "Which?"),
  );
  const heading = /## Issue .*/;
  expect((await world.syncAsAgent()).match(heading)![0]).toBe(
    next.match(heading)![0],
  );
  await world.nocodb.close();
});

test("Nothing is open, in a quiet week: the reply says that the sync is clean and prints a report of a few lines", async () => {
  await withWorld(
    {
      projects: [project("Pkite", "Mend the kite", { notes: "New tail." })],
      records: [
        {
          "Project Name": "Mend the kite",
          Goal: "New tail.",
          "Things UUID": project("Pkite", "").id,
        },
      ],
    },
    async (world) => {
      const reply = await world.syncAsAgent();
      expect(reply).toStartWith("The sync is clean.");
      expect(commandsIn(reply)).toEqual([]);
      const report = await world.report();
      expect(reply).toEndWith(report);
      expect(report).toMatch(
        /^# prjsync report\nLatest sync: .* UTC\nProjects: 1 unchanged$/,
      );
    },
  );
});

test("Items are waiting: each is listed with its question, and the report ends with the owner's command", async () => {
  const world = await openWorldWithEveryIssue();
  await world.syncAsAgent();
  for (const kind of ["uuid_conflict", "invalid_value"]) {
    const shown = await showIssue(world, kind);
    await world.resolve(
      fillIn(commandWith(shown, "--defer"), `What about ${kind}?`),
    );
  }
  const report = await world.report();
  const [, waiting = ""] = report.split("## Waiting for you\n");
  const [section = ""] = waiting.split("\n\n");
  expect(section).toContain('Question: "What about uuid_conflict?"');
  expect(section).toContain('Question: "What about invalid_value?"');
  expect(report).toEndWith(
    "\n\nRun `prjsync review` to settle what waits for you.",
  );
  await world.nocodb.close();
});

test("The report covers the latest sync and every choice since", async () => {
  const world = await openWorldWithEveryIssue();
  await addEveryFact(world);
  const report = await world.report();
  const headings = report.match(/(?<=^## ).*/gm);
  expect(headings).toEqual([
    "Decided",
    "Chosen, but not carried out",
    "Waiting for you",
    "Open, and nobody decided",
    "Merged notes that nobody has reviewed",
    "Could not be written",
    "Commands that stopped",
    "Created in NocoDB",
    "Created in Things",
    "Records held back, so not created in Things",
    "Open in Things, but the record is closed",
    "Active records whose project is not open",
    "In the decisions file, but not found",
  ]);
  expect(report).toContain('Reason: "Another boat"');
  expect(report).toContain("The power went out");
  expect(report).toContain(NAMES.unmatched);
  await world.nocodb.close();
});

async function addEveryFact(world: World): Promise<void> {
  await world.insert({
    "Project Name": "Visit seven bridges",
    Status: "Backlog",
  });
  await world.patch(10, { Status: "On Hold" });
  world.decisions = "## Ignored records\n- 777";
  await world.syncAsAgent();
  const choose = async (kind: string, option: string, words: string) => {
    const shown = await showIssue(world, kind);
    await world.resolve(fillIn(commandWith(shown, option), words));
  };
  await choose("unmatched_project", "--create", "Another boat");
  await choose("invalid_value", "--defer", "Which area?");
  await choose("write_failed", "--retry", "");
  const { records } = await world.parts();
  const run = await records.startChoice({
    onlyProject: null,
    syncsStatus: true,
  });
  await run.stop("The power went out.", { failures: [], alsoChanged: [] });
}

test("A sync that stopped is in the report, with its cause and what failed", async () => {
  const world = await openWorldWithEveryIssue();
  const { records } = await world.parts();
  expect(await world.report()).toBe("# prjsync report\nNo sync has run yet.");
  const run = await records.startRun({ onlyProject: null, syncsStatus: false });
  await run.stop("Things could not be read.", {
    failures: [],
    alsoChanged: [],
  });
  const report = await world.report();
  expect(report).toContain("It stopped: Things could not be read.");
  expect(report).toContain("It left the status tags in Things alone.");
  await world.nocodb.close();
});

test("A dry run shows what would happen and offers no commands", async () => {
  const world = await openWorldWithEveryIssue();
  const { records } = await world.parts();
  const reply = renderReply(
    replyToDryRun(await world.plan(), records),
    "markdown",
  );
  expect(reply).toContain("Nothing was changed");
  expect(reply).toContain("Would ask: uuid_conflict");
  expect(reply).toContain("Would change in");
  expect(reply).not.toContain("prjsync resolve");
  await world.nocodb.close();
});

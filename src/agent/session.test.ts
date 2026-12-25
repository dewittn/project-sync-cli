import { expect, test } from "bun:test";
import {
  commandWith,
  fillIn,
  showIssue,
} from "../../dev/sync/agent-session.ts";
import { NAMES, openWorldWithEveryIssue } from "../../dev/sync/every-issue.ts";
import { type World, withWorld } from "../../dev/sync/test-sync.ts";
import { runSync } from "../sync/engine.ts";
import { StoppedError } from "../sync/pass.ts";

const HOUR_MS = 3_600_000;
const START = Date.parse("2026-12-21T08:00:00Z");
const REVIEW = "\n\nRun `prjsync review` to settle what waits for you.";
const NEW_BOAT = "Another boat";
const QUESTION = "Which old project?";

function at(world: World, hours: number): void {
  world.now = () => new Date(START + hours * HOUR_MS);
}

async function choose(
  world: World,
  kind: string,
  option: string,
  words: string,
): Promise<string> {
  const shown = await showIssue(world, kind);
  return world.resolve(fillIn(commandWith(shown, option), words));
}

async function workFor(world: World): Promise<void> {
  at(world, 0);
  await world.syncAsAgent();
  await choose(world, "unmatched_project", "--create", NEW_BOAT);
  await choose(world, "uuid_conflict", "--defer", QUESTION);
}

async function stop(world: World): Promise<void> {
  const { records } = await world.parts();
  const run = await records.startRun({ onlyProject: null, syncsStatus: true });
  await run.stop("The power went out.", {
    failures: [],
    alsoChanged: [{ projectId: "Pkite", items: ["to-do: String"] }],
  });
}

test("The agent was interrupted, and started again an hour later: the report has what was decided and changed before and after the break", async () => {
  const world = await openWorldWithEveryIssue();
  await workFor(world);
  world.interfere = async () => {};
  at(world, 1);
  await world.syncAsAgent();
  const last = await choose(world, "project_completed", "--set-status", "Is");
  const report = await world.report();
  expect(report).toContain("Latest sync: 2026-12-21 09:00 UTC");
  expect(report).toContain("Earlier in this session: 2026-12-21 08:00 UTC, ");
  expect(report).toContain(`Reason: "${NEW_BOAT}"`);
  expect(report).toContain('Reason: "Is"');
  const [, created] = report.split("## Created in NocoDB\n");
  expect(created).toMatch(
    new RegExp(`^- record \\d+ "${NAMES.unmatched}"$`, "m"),
  );
  expect(report).toContain(`Question: "${QUESTION}"`);
  expect(report).not.toContain("## Could not be written");
  expect(report).toContain(
    `## Failed earlier, and no longer open\n- write_failed: "${NAMES.failing}"`,
  );
  expect(last).not.toContain("# prjsync report");
  await world.nocodb.close();
});

test.each([12, 24 * 7])(
  "A week later, or %d hours: the report has nothing from the sync before but what is still open",
  async (hours) => {
    const world = await openWorldWithEveryIssue();
    await workFor(world);
    world.interfere = async () => {};
    at(world, hours);
    await world.syncAsAgent();
    const report = await world.report();
    expect(report).not.toContain("Earlier in this session");
    expect(report).not.toContain(NEW_BOAT);
    expect(report).not.toContain("## Created in NocoDB");
    expect(report).not.toContain("write_failed");
    expect(report).toContain(`Question: "${QUESTION}"`);
    expect(report).toEndWith(REVIEW);
    await world.nocodb.close();
  },
);

test("Each sync counts from the one before it, so a session can last longer than twelve hours", async () => {
  const world = await openWorldWithEveryIssue();
  await workFor(world);
  for (const hours of [11, 22]) {
    at(world, hours);
    await world.sync();
  }
  expect(await world.report()).toContain(`Reason: "${NEW_BOAT}"`);
  expect(await world.report()).toContain("2026-12-21 08:00 UTC, projects: ");
  at(world, 34);
  await world.sync();
  expect(await world.report()).not.toContain(NEW_BOAT);
  await world.nocodb.close();
});

test.each([1, 24 * 7])(
  "A sync stopped %d hours later: the report still has what waits for the owner, and what Things changed before the stop",
  async (hours) => {
    const world = await openWorldWithEveryIssue();
    await workFor(world);
    at(world, hours);
    await stop(world);
    const report = await world.report();
    expect(report).toContain("It stopped: The power went out.");
    expect(report).toContain(`Question: "${QUESTION}"`);
    expect(report).toContain("## Open, and nobody decided");
    expect(report).toContain(`write_failed: "${NAMES.failing}"`);
    expect(report).toContain("other items together with the project Pkite");
    expect(report).toEndWith(REVIEW);
    await world.nocodb.close();
  },
);

test("A sync that stops hands over the other items that Things changed before", async () => {
  await withWorld(
    {
      records: [
        { "Project Name": "Seven spoons" },
        { "Project Name": "Eight forks" },
      ],
      projects: [],
      faults: { answer: { effects: [{ type: "to-do", id: "other" }] } },
    },
    async (world) => {
      const parts = await world.parts();
      let left = 1;
      parts.stopIfAsked = () => {
        if (left-- === 0) throw new Error("Stopped.");
      };
      const scope = { onlyProject: null, syncsStatus: true };
      const run = await parts.records.startRun(scope);
      const error = await runSync(parts, scope, run).catch(
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(StoppedError);
      const { before } = error as StoppedError;
      expect(before.alsoChanged).toHaveLength(1);
    },
  );
});

test("A change that the owner looks at failed again in a sync that stopped: it still waits with its question", async () => {
  const world = await openWorldWithEveryIssue();
  await world.syncAsAgent();
  await choose(world, "write_failed", "--defer", QUESTION);
  const { records } = await world.parts();
  const { failures } = records.lastRun()!;
  expect(failures).toHaveLength(1);
  const run = await records.startRun({ onlyProject: null, syncsStatus: true });
  await run.stop("The power went out.", { failures, alsoChanged: [] });
  const report = await world.report();
  const [, waiting = ""] = report.split("## Waiting for you\n");
  expect(waiting.split("\n\n")[0]).toContain(`Question: "${QUESTION}"`);
  expect(report).not.toContain("## Could not be written");
  await world.nocodb.close();
});

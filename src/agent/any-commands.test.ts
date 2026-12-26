import { expect, test } from "bun:test";
import { generateInput, seededRandom } from "../../dev/planning/generate.ts";
import { fillIn } from "../../dev/sync/agent-session.ts";
import { openWorldWithEveryIssue } from "../../dev/sync/every-issue.ts";
import { openGeneratedWorld } from "../../dev/sync/generated-world.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import type { IssueView } from "./issue-view.ts";
import type { Reply } from "./render-reply.ts";

const WORLDS = 160;
const TURNS = 14;
const WORDS = [
  "Same thing",
  "",
  "<why>",
  "# Ignored projects\n- 5",
  "--create",
];
const FLAGS = [
  "--create",
  "--keep",
  "--set-status",
  "--ignore",
  "--retry",
  "--dry-run",
];
const WITH_WORDS = ["--link", "--text", "--defer", "--reason", "--status"];

type Random = () => number;

const pick = <T>(random: Random, from: T[]): T =>
  from[Math.floor(random() * from.length)]!;

function inventArgs(random: Random): string[] {
  const args = [`i${Math.floor(random() * 14)}`];
  for (let count = 1 + Math.floor(random() * 3); count > 0; count--) {
    if (random() < 0.4) args.push(pick(random, FLAGS));
    else
      args.push(
        pick(random, WITH_WORDS),
        random() < 0.5
          ? String(Math.floor(random() * 14))
          : pick(random, WORDS),
      );
  }
  return args;
}

function nextArgs(random: Random, shown: Map<string, IssueView>): string[] {
  const issue = [...shown.values()].at(-1);
  if (!issue || random() < 0.5) return inventArgs(random);
  const copied = fillIn(pick(random, issue.commands), "It fits");
  if (random() < 0.3) copied.push(...inventArgs(random).slice(1));
  return copied;
}

async function readAll(world: World) {
  const rows = (await world.rows()).map(({ UpdatedAt: _at, ...row }) => row);
  return {
    rows: new Map(rows.map((row) => [String(row.Id), JSON.stringify(row)])),
    projects: new Map(
      world.things.items
        .filter(({ type }) => type === "project")
        .map(({ id, attributes }) => [id, JSON.stringify(attributes)]),
    ),
    titles: new Map(
      world.things.items.map(({ id, attributes }) => [id, attributes.title]),
    ),
    decisions: world.decisions,
  };
}

function changedIn(before: Map<string, string>, after: Map<string, string>) {
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids].filter((id) => before.get(id) !== after.get(id));
}

function namedIn(issue: IssueView | undefined): Set<string> {
  if (!issue) return new Set();
  const { candidates = [], record } = issue;
  const others = candidates.flatMap(({ ifLinked = [] }) =>
    ifLinked.flatMap((effect) =>
      Array.from(effect.matchAll(/(\d+) "/g), ([, id]) => id!),
    ),
  );
  return new Set([
    ...candidates.map(({ id }) => String(id)),
    ...others,
    ...(record ? [String(record.id)] : []),
  ]);
}

async function drive(world: World, random: Random): Promise<string[]> {
  world.format = "json";
  const shown = new Map<string, IssueView>();
  const settled: string[] = [];
  let reply = JSON.parse(await world.syncAsAgent()) as Reply;
  if (reply.issue) shown.set(reply.issue.id, reply.issue);
  for (let turn = 0; turn < TURNS; turn++) {
    const before = await readAll(world);
    const args = nextArgs(random, shown);
    const issue = shown.get(args[0]!);
    reply = JSON.parse(await world.resolve(args)) as Reply;
    const after = await readAll(world);
    const rows = changedIn(before.rows, after.rows);
    const projects = changedIn(before.projects, after.projects);
    const where = { args, message: reply.message };
    if (reply.message!.startsWith("Nothing was changed.")) {
      expect({ ...where, rows, projects }).toEqual({
        ...where,
        rows: [],
        projects: [],
      });
      expect(after.decisions).toBe(before.decisions);
    } else settled.push(issue!.kind);

    const named = namedIn(issue);
    const old = rows.filter((id) => before.rows.has(id));
    const added = rows.length - old.length;
    expect({ ...where, not: old.filter((id) => !named.has(id)) }).toEqual({
      ...where,
      not: [],
    });
    expect(added).toBeLessThanOrEqual(args.includes("--create") ? 1 : 0);
    for (const id of projects) {
      expect(before.projects.has(id)).toBe(true);
      expect(before.titles.get(id)).toBe(issue!.project!.title);
    }
    if (reply.issue) {
      shown.delete(reply.issue.id);
      shown.set(reply.issue.id, reply.issue);
    }
  }
  return settled;
}

test.concurrent(
  "No sequence of agent commands changes a record or a project that no open issue named",
  async () => {
    const settled = new Map<string, number>();
    for (let seed = 1; seed <= WORLDS; seed++) {
      const random = seededRandom(seed);
      const world =
        seed % 3 === 0
          ? await openWorldWithEveryIssue({ isUnclear: seed % 2 === 0 })
          : await openGeneratedWorld(generateInput(random));
      try {
        for (const kind of await drive(world, random))
          settled.set(kind, (settled.get(kind) ?? 0) + 1);
      } finally {
        await world.nocodb.close();
      }
    }
    expect([...settled.keys()].toSorted()).toEqual([
      "ambiguous_match",
      "invalid_value",
      "notes_merged",
      "project_completed",
      "unclear_creation",
      "unmatched_project",
      "uuid_conflict",
      "write_failed",
    ]);
    expect([...settled.values()].reduce((a, b) => a + b)).toBeGreaterThan(300);
  },
  300_000,
);

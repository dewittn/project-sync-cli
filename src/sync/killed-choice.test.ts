import { expect, test } from "bun:test";
import { seededRandom } from "../../dev/planning/generate.ts";
import {
  commandWith,
  describeAll,
  fillIn,
  showIssue,
} from "../../dev/sync/agent-session.ts";
import { openWorldWithEveryIssue } from "../../dev/sync/every-issue.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import type { World } from "../../dev/sync/test-sync.ts";

const WORDS = "Because the two are the same";
const NO_CHOICE = "none";
const SEED = 20261224;
const KILLED_TWICE = 110;

type Prepared = { world: World; args: string[]; before: string };
type Case = [
  name: string,
  kind: string,
  about: string,
  option: string,
  heals?: boolean,
];

const CASES: Case[] = [
  ["a link that merges", "unmatched_project", "", "--link 1"],
  ["a creation", "unmatched_project", "", "--create"],
  ["an ignored project", "unmatched_project", "", "--ignore"],
  ["a link that passes over a record", "ambiguous_match", "Pamb", "--link 3"],
  ["a link that clears a UUID", "ambiguous_match", "PdoubLed", "--link 6"],
  ["a link that takes a record", "uuid_conflict", "", "--link 4"],
  ["a status", "project_completed", "", "--set-status"],
  ["a tidied text", "notes_merged", "", "--text"],
  ["a kept text", "notes_merged", "", "--keep"],
  ["a deferral", "invalid_value", "", "--defer"],
  ["a retry", "write_failed", "", "--retry", true],
];

async function prepare([
  ,
  kind,
  about,
  option,
  heals = false,
]: Case): Promise<Prepared> {
  const world = await openWorldWithEveryIssue({ isFailing: heals });
  await world.syncAsAgent();
  const reply = await showIssue(world, kind, about);
  if (heals) world.interfere = async () => {};
  return {
    world,
    args: fillIn(commandWith(reply, option), WORDS),
    before: world.decisions,
  };
}

async function kill({ world, args }: Prepared, point: number): Promise<string> {
  const killer = new KillSwitch(point);
  await Promise.race([
    world.resolve(args, { kill: killer }),
    killer.killed.promise,
  ]);
  if (killer.passed.length !== point) throw new Error(`No point ${point}.`);
  return `${point}: ${killer.passed.at(-1)}`;
}

function finishedChoices(world: World) {
  const entries = world.journal();
  return entries.flatMap((entry) => {
    if (entry.event !== "chosen") return [];
    const end = entries.find(
      (one) => one.event === "choice ended" && one.choiceId === entry.id,
    );
    return [
      {
        reason: entry.reason ?? entry.question ?? entry.text ?? NO_CHOICE,
        outcome: end?.event === "choice ended" ? end.outcome : "open",
      },
    ];
  });
}

const CONTINUED: [string, (prepared: Prepared) => Promise<unknown>][] = [
  ["the same command", ({ world, args }) => world.resolve(args)],
  ["sync --agent", ({ world }) => world.syncAsAgent()],
];

for (const one of CASES)
  for (const [how, carryOn] of CONTINUED)
    test.concurrent(
      `Killed at any point: ${one[0]}, then ${how}, ends where the complete one ends`,
      async () => {
        const complete = await prepare(one);
        const counting = new KillSwitch();
        await complete.world.resolve(complete.args, { kill: counting });
        const direct = await describeAll(complete.world);
        await complete.world.syncAsAgent();
        const expected = await describeAll(complete.world);
        const choices = finishedChoices(complete.world);
        expect(choices).toEqual([
          { reason: expect.any(String), outcome: "done" },
        ]);
        await complete.world.nocodb.close();

        for (let point = 1; point <= counting.passed.length; point++) {
          const killed = await prepare(one);
          const { world } = killed;
          const where = await kill(killed, point);
          const wasSaved = finishedChoices(world).length > 0;
          await carryOn(killed);
          if (how === "the same command")
            expect({ where, ...(await describeAll(world)) }).toEqual({
              where,
              ...direct,
            });
          if (!wasSaved) await world.resolve(killed.args);
          await world.syncAsAgent();
          expect({ where, ...(await describeAll(world)) }).toEqual({
            where,
            ...expected,
          });
          const isDoneBySync =
            !wasSaved && how !== "the same command" && one[3] === "--retry";
          expect({ where, choices: finishedChoices(world) }).toEqual({
            where,
            choices: isDoneBySync ? [] : choices,
          });
          const writes = world.writes();
          await world.syncAsAgent();
          expect({ where, more: world.writes() - writes }).toEqual({
            where,
            more: 0,
          });
          await world.nocodb.close();
        }
      },
      300_000,
    );

const OWNER_LINE = "STOP, this is for me";

for (const one of CASES)
  test.concurrent(
    `Killed at any point: ${one[0]}, and the owner defers it before the next sync: the owner's line stays, and nothing more of the choice is done`,
    async () => {
      const complete = await prepare(one);
      const counting = new KillSwitch();
      await complete.world.resolve(complete.args, { kill: counting });
      await complete.world.nocodb.close();
      for (let point = 1; point <= counting.passed.length; point++) {
        const killed = await prepare(one);
        const { world } = killed;
        const where = await kill(killed, point);
        const [stored] = finishedChoices(world);
        const chosen = world.journal().find(({ event }) => event === "chosen");
        if (chosen?.event !== "chosen" || stored!.outcome !== "open") {
          await world.nocodb.close();
          continue;
        }
        const { key } = chosen.issue;
        const line = `- ${key} | ${OWNER_LINE}`;
        const isUntouched = !world
          .journal()
          .some(
            (entry) => entry.event === "change" && entry.runId === chosen.runId,
          );
        const kept = world.decisions.replace(new RegExp(`- ${key}.*\\n`), "");
        world.setDecisions(
          kept.replace("## Deferred issues\n", `## Deferred issues\n${line}\n`),
        );
        const rows = await world.rows();
        await world.syncAsAgent();
        expect({ where, has: world.decisions.includes(line) }).toEqual({
          where,
          has: true,
        });
        const isUndone = isUntouched && kept === complete.before;
        if (isUndone && one[3] !== "--retry") {
          expect({ where, choices: finishedChoices(world) }).toEqual({
            where,
            choices: [{ reason: expect.any(String), outcome: "dropped" }],
          });
          expect({ where, rows: await world.rows() }).toEqual({ where, rows });
        }
        const writes = world.writes();
        await world.syncAsAgent();
        expect({ where, more: world.writes() - writes }).toEqual({
          where,
          more: 0,
        });
        await world.nocodb.close();
      }
    },
    300_000,
  );

test.concurrent(
  "Killed twice, the second time while the first choice is finished: nothing is done twice",
  async () => {
    const random = seededRandom(SEED);
    for (let round = 0; round < KILLED_TWICE; round++) {
      const one = CASES[round % CASES.length]!;
      const complete = await prepare(one);
      const counting = new KillSwitch();
      await complete.world.resolve(complete.args, { kill: counting });
      await complete.world.syncAsAgent();
      const expected = await describeAll(complete.world);
      await complete.world.nocodb.close();

      const killed = await prepare(one);
      const { world, args } = killed;
      const first = 1 + Math.floor(random() * counting.passed.length);
      const second = 1 + Math.floor(random() * counting.passed.length);
      const where = `${one[0]}: ${await kill(killed, first)}, ${second}`;
      const again = new KillSwitch(second);
      await Promise.race([
        world.resolve(args, { kill: again }),
        again.killed.promise,
      ]);
      await world.resolve(args);
      await world.syncAsAgent();
      expect({ where, ...(await describeAll(world)) }).toEqual({
        where,
        ...expected,
      });
      expect({ where, choices: finishedChoices(world).length }).toEqual({
        where,
        choices: 1,
      });
      await world.nocodb.close();
    }
  },
  300_000,
);

test("the cases hold every way to settle an issue", () => {
  expect(new Set(CASES.map(([, , , option]) => option.split(" ")[0]))).toEqual(
    new Set([
      "--link",
      "--create",
      "--ignore",
      "--set-status",
      "--text",
      "--keep",
      "--defer",
      "--retry",
    ]),
  );
});

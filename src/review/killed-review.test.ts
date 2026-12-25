import { expect, test } from "bun:test";
import {
  type Reaction,
  walkThrough,
  walkUntilKilled,
} from "../../dev/review/scripted-review.ts";
import { describeAll } from "../../dev/sync/agent-session.ts";
import { NAMES, openWorldWithEveryIssue } from "../../dev/sync/every-issue.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import type { ChoiceResolution } from "../sync/choices.ts";

type Case = {
  name: string;
  resolution: ChoiceResolution;
  about: string;
  script: Reaction[];
  before?: (world: World) => unknown;
  during?: (world: World) => Promise<void>;
};

const YES = "Yes, link them";
const IGNORED_LINE = "- 1 | the owner's own words";

const CASES: Case[] = [
  {
    name: "a record that was searched for",
    resolution: "link",
    about: NAMES.unmatched,
    script: ["Look for another", "tune", "Low strings", YES],
  },
  {
    name: "a record taken off the ignore list",
    resolution: "link",
    about: NAMES.unmatched,
    script: ["Look for another", "hull", "on the ignore list", YES],
    before: (world) =>
      (world.decisions = `## Ignored records\n${IGNORED_LINE}\n- 77 | stays\n`),
  },
  {
    name: "a link that clears another record",
    resolution: "link",
    about: NAMES.doubled,
    script: ["Bind a second notebook", YES],
  },
  {
    name: "a new record",
    resolution: "create",
    about: NAMES.unmatched,
    script: ["Make a new record"],
  },
  {
    name: "an ignored project",
    resolution: "ignore",
    about: NAMES.unmatched,
    script: ["Never sync", "Yes, never"],
  },
  {
    name: "a status",
    resolution: "set-status",
    about: NAMES.completed,
    script: ["Set the Status"],
  },
  {
    name: "a kept text",
    resolution: "keep",
    about: NAMES.merged,
    script: ["Keep the text"],
  },
  {
    name: "only the Goal",
    resolution: "text",
    about: NAMES.merged,
    script: ["only what was in the Goal"],
  },
  {
    name: "a typed text",
    resolution: "text",
    about: NAMES.merged,
    script: ["Type a new text", "Twelve white swans"],
  },
  {
    name: "an area that was added",
    resolution: "retry",
    about: NAMES.invalid,
    script: ["I have corrected it"],
    during: (world) => world.nocodb.addOption("Area", "Nowhere"),
  },
  {
    name: "a failed write, tried again",
    resolution: "retry",
    about: NAMES.failing,
    script: ["Try again"],
    before: (world) => (world.interfere = async () => {}),
  },
  {
    name: "the project of an uncertain creation",
    resolution: "link",
    about: NAMES.unclear,
    script: ["Cross seven rivers", YES],
  },
  {
    name: "none of the projects",
    resolution: "none of them",
    about: NAMES.unclear,
    script: ["None of them"],
  },
  {
    name: "an ignored record",
    resolution: "ignore",
    about: NAMES.unclear,
    script: ["Never make a project", "Yes, never"],
  },
];

async function prepare({ before, resolution, about }: Case): Promise<World> {
  const world = await openWorldWithEveryIssue({
    isFailing: resolution === "retry" && about === NAMES.failing,
    isUnclear: about === NAMES.unclear,
  });
  await world.sync();
  await before?.(world);
  return world;
}

function outcomes(world: World) {
  const entries = world.journal();
  return entries.flatMap((entry) => {
    if (entry.event !== "chosen") return [];
    const end = entries.find(
      (one) => one.event === "choice ended" && one.choiceId === entry.id,
    );
    const outcome = end?.event === "choice ended" ? end.outcome : "open";
    return [{ resolution: entry.resolution, by: entry.by, outcome }];
  });
}

for (const one of CASES)
  test.concurrent(
    `Killed at any point: ${one.name}: what was answered stays answered, and the next review ends where the complete one ends`,
    async () => {
      const { about, resolution, during } = one;
      const corrected = new Set<World>();
      const scriptFor = (world: World): Reaction[] => [
        async () => {
          if (!during || corrected.has(world)) return;
          await during(world);
          corrected.add(world);
        },
        ...one.script,
      ];
      const complete = await prepare(one);
      const counting = new KillSwitch();
      await walkThrough(complete, scriptFor(complete), {
        kill: counting,
        about,
      });
      const direct = await describeAll(complete);
      await complete.sync();
      const expected = await describeAll(complete);
      const choices = [{ resolution, by: "person", outcome: "done" }];
      expect(outcomes(complete)).toEqual(choices as never);
      await complete.nocodb.close();

      for (let point = 1; point <= counting.passed.length; point++) {
        const world = await prepare(one);
        const where = await walkUntilKilled(world, scriptFor(world), {
          point,
          about,
        });
        const wasSaved = outcomes(world).length > 0;
        const isLeftToSync = !wasSaved && corrected.has(world);
        const { text } = await walkThrough(
          world,
          wasSaved ? [] : scriptFor(world),
          {
            about,
          },
        );
        if (!isLeftToSync)
          expect({ where, ...(await describeAll(world)) }).toEqual({
            where,
            ...direct,
          });
        expect({ where, choices: outcomes(world) }).toEqual({
          where,
          choices: isLeftToSync ? [] : choices,
        } as never);
        expect({ where, isFailed: text.includes("Failed") }).toEqual({
          where,
          isFailed: false,
        });
        await world.sync();
        expect({ where, ...(await describeAll(world)) }).toEqual({
          where,
          ...expected,
        });
        await world.nocodb.close();
      }
    },
    60_000,
  );

import { expect, test } from "bun:test";
import {
  type Reaction,
  RETURN,
  ScriptedCanvas,
  typing,
} from "../../dev/review/scripted-canvas.ts";
import {
  walkThrough,
  walkUntilKilled,
} from "../../dev/review/scripted-review.ts";
import { describeAll } from "../../dev/sync/agent-session.ts";
import { NAMES, openWorldWithEveryIssue } from "../../dev/sync/every-issue.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import type { ChoiceResolution } from "../sync/choices.ts";
import { BOARD, WORDS } from "./wording.ts";

type Case = {
  name: string;
  resolution: ChoiceResolution;
  about: string;
  script: Reaction[];
  before?: (world: World) => unknown;
  during?: (world: World) => Promise<void>;
};

const YES = BOARD.yes;
const SEARCH = "Search the other records";
const IGNORED_LINE = "- 1 | the owner's own words";

const CASES: Case[] = [
  {
    name: "a record that was searched for",
    resolution: "link",
    about: NAMES.unmatched,
    script: [SEARCH, typing("tune"), "record 2", YES],
  },
  {
    name: "a record taken off the ignore list",
    resolution: "link",
    about: NAMES.unmatched,
    script: [SEARCH, typing("hull"), RETURN, YES],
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
    script: ["Never sync", YES],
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
    script: ["Keep both"],
  },
  {
    name: "only the Goal",
    resolution: "text",
    about: NAMES.merged,
    script: ["Only the Goal"],
  },
  {
    name: "a typed text",
    resolution: "text",
    about: NAMES.merged,
    script: ["Type a new text", typing("Twelve white swans"), RETURN],
  },
  {
    name: "an area that was added",
    resolution: "retry",
    about: NAMES.invalid,
    script: ["It is corrected"],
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
    script: ["Cross seven rivers"],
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
    script: ["Never make a project", YES],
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

class StopSwitch extends KillSwitch {
  readonly #point: number;
  readonly #stop: () => void;

  constructor(point: number, stop: () => void) {
    super();
    this.#point = point;
    this.#stop = stop;
  }

  override async pass(name: string): Promise<void> {
    await super.pass(name);
    if (this.passed.length === this.#point) this.#stop();
  }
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
        about,
        ...one.script,
      ];
      const complete = await prepare(one);
      const counting = new KillSwitch();
      await walkThrough(complete, scriptFor(complete), {
        kill: counting,
      });
      const direct = await describeAll(complete);
      await complete.sync();
      const expected = await describeAll(complete);
      const choices = [{ resolution, by: "person", outcome: "done" }];
      expect(outcomes(complete)).toEqual(choices as never);
      await complete.nocodb.close();

      for (let point = 1; point <= counting.passed.length; point++) {
        const world = await prepare(one);
        const where = await walkUntilKilled(world, scriptFor(world), point);
        const wasSaved = outcomes(world).length > 0;
        const isLeftToSync = !wasSaved && corrected.has(world);
        const { text } = await walkThrough(
          world,
          wasSaved || isLeftToSync ? [] : scriptFor(world),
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
    300_000,
  );

for (const one of CASES)
  test.concurrent(
    `Stopped at any point: ${one.name}: an answer that was given is finished, and the summary has it`,
    async () => {
      const { about, during, script } = one;
      const scriptFor = (world: World): Reaction[] => [
        () => during?.(world),
        about,
        ...script,
      ];
      const complete = await prepare(one);
      const counting = new KillSwitch();
      await walkThrough(complete, scriptFor(complete), { kill: counting });
      const expected = await describeAll(complete);
      await complete.nocodb.close();

      let finished = 0;
      for (let point = 1; point <= counting.passed.length; point++) {
        const world = await prepare(one);
        const canvas = new ScriptedCanvas(scriptFor(world));
        const kill = new StopSwitch(point, () => canvas.stop());
        const { text, summary } = await walkThrough(world, [], {
          canvas,
          kill,
        });
        const where = `${point}: ${counting.passed[point - 1]}`;
        if (text.includes(WORDS.saving)) {
          finished++;
          expect({ where, ...(await describeAll(world)) }).toEqual({
            where,
            ...expected,
          });
          expect(summary).toMatch(/^✓ /m);
          expect(summary).toContain("1 answer is saved.");
        } else expect(outcomes(world)).toEqual([]);
        await world.nocodb.close();
      }
      expect(finished).toBeGreaterThan(1);
    },
    300_000,
  );

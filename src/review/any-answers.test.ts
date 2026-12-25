import { expect, test } from "bun:test";
import { type Random, seededRandom } from "../../dev/planning/generate.ts";
import {
  changeSomething,
  openWorldWithQuestions,
  pick,
} from "../../dev/review/any-questions.ts";
import {
  compareMarks,
  isNamedIn,
  isToldBefore,
} from "../../dev/review/compare-marks.ts";
import {
  DOWN,
  ESCAPE,
  type Reaction,
  RETURN,
  ScriptedCanvas,
  typing,
} from "../../dev/review/scripted-canvas.ts";
import { walkThrough } from "../../dev/review/scripted-review.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import type { Size } from "../prompts/canvas.ts";
import type { Row } from "../prompts/styled.ts";
import { BOARD } from "./wording.ts";

type Visit = {
  world: World;
  canvas: () => ScriptedCanvas;
  random: Random;
};
type Asked = {
  frame: string;
  from: number;
  isLossShown: boolean;
  isAskedAgain: boolean;
};
type Settings = {
  sizeFor?: (random: Random) => Size;
  meddle?: (world: World, random: Random) => Promise<void>;
  check: (world: World, asked: Asked, reply: string) => void;
};

const SEEDS = Array.from({ length: 160 }, (_, index) => index + 1);
const MAX_ANSWERS = 4;
const VERY_TALL = 1000;
const NOT_USED = /your answer was not used|your answer changed nothing/i;
const WORDS = ["", "", "a", "bu", "gard", "te"];

async function answerEverywhere({
  sizeFor,
  meddle,
  check,
}: Settings): Promise<Set<string>> {
  const resolutions = new Set<string>();
  for (const seed of SEEDS) {
    const random = seededRandom(seed);
    const world = await openWorldWithQuestions(random);
    const visit: Visit = { world, random, canvas: () => canvas };
    const canvas: ScriptedCanvas = new ScriptedCanvas(
      answerAtRandom(visit, meddle, check),
      sizeFor?.(random),
    );
    try {
      await walkThrough(world, [], { canvas });
      for (const entry of world.journal())
        if (entry.event === "chosen") {
          resolutions.add(entry.resolution);
          if (entry.isPicked) resolutions.add("searched");
        }
    } catch (error) {
      throw new Error(`Seed ${seed}: ${String(error)}`, { cause: error });
    } finally {
      await world.nocodb.close();
    }
  }
  return resolutions;
}

async function* answerAtRandom(
  visit: Visit,
  meddle: Settings["meddle"],
  check: Settings["check"],
): AsyncGenerator<Reaction> {
  const { world, canvas, random } = visit;
  for (let turn = 0; turn < MAX_ANSWERS; turn++) {
    yield* moveBy(random, 6);
    yield RETURN;
    yield* chooseAtRandom(visit);
    const asked: Asked = {
      frame: canvas().last,
      from: world.journal().length,
      isLossShown: isLossShown(canvas()),
      isAskedAgain: false,
    };
    await meddle?.(world, random);
    yield RETURN;
    if (canvas().labels[0]?.startsWith(BOARD.yes)) {
      asked.frame = canvas().last;
      asked.isAskedAgain = true;
      yield BOARD.yes;
    }
    if (canvas().last.includes(BOARD.listKeys))
      check(world, asked, canvas().last);
    while (!canvas().last.includes(BOARD.listKeys)) yield ESCAPE;
  }
}

async function* chooseAtRandom({
  world,
  canvas,
  random,
}: Visit): AsyncGenerator<Reaction> {
  yield* moveBy(random, canvas().labels.length);
  const isAt = (label: string) => canvas().pointed.includes(label);
  if (isAt("Leave it for now") && random() < 0.9) yield DOWN;
  if (isAt("Search the other")) {
    yield RETURN;
    yield typing(pick(WORDS, random));
    yield* moveBy(random, canvas().labels.length);
  } else if (isAt("Type a new text")) {
    yield RETURN;
    yield typing(pick(["Six boards.", "Quite another text"], random));
  } else if (isAt("It is corrected"))
    await world.nocodb.addOption("Area", "Nowhere");
}

function* moveBy(random: Random, most: number): Generator<Reaction> {
  for (let moves = Math.floor(random() * most); moves > 0; moves--) yield DOWN;
}

function isLossShown(canvas: ScriptedCanvas): boolean {
  const { columns } = canvas.size;
  const whole = canvas.drawAt({ columns, rows: VERY_TALL });
  return lostIn(canvas.rows) === lostIn(whole);
}

function lostIn(rows: Row[]): string {
  return rows
    .flat()
    .flatMap(({ tone, text }) => (tone === "lost" ? [text] : []))
    .join("|");
}

function changesSince(world: World, from: number) {
  return world
    .journal()
    .slice(from)
    .flatMap((entry) => (entry.event === "change" ? [entry] : []));
}

function checkMarks(world: World, { frame, from }: Asked, reply: string) {
  const changes = changesSince(world, from);
  if (NOT_USED.test(reply)) return expect(changes).toEqual([]);
  const { unmarked, notWritten, links } = compareMarks(frame, changes);
  expect({
    frame,
    reply,
    notWritten,
    notNamed: unmarked.filter((one) => !isNamedIn(reply, one)),
    notTold: links.filter((one) => !isToldBefore(frame, one)),
  }).toEqual({ frame, reply, notWritten: [], notNamed: [], notTold: [] });
}

test("A Choice Shows What It Would Change: what the screen marked is what is written, for random questions and every kind of choice", async () => {
  const resolutions = await answerEverywhere({ check: checkMarks });
  expect([...resolutions].toSorted()).toEqual([
    "create",
    "ignore",
    "keep",
    "link",
    "none of them",
    "retry",
    "searched",
    "set-status",
    "text",
  ]);
}, 60_000);

test("The data has changed since: whatever was edited meanwhile, only what was marked is written, or it is named with the value it replaced", async () => {
  let refused = 0;
  await answerEverywhere({
    meddle: changeSomething,
    check: (world, asked, reply) => {
      if (NOT_USED.test(reply)) refused++;
      checkMarks(world, asked, reply);
    },
  });
  expect(refused).toBeGreaterThan(25);
}, 60_000);

test("a text that is replaced and not shown whole is asked about once more, at any size", async () => {
  let hidden = 0;
  await answerEverywhere({
    sizeFor: (random) => ({
      columns: 40 + Math.floor(random() * 100),
      rows: 10 + Math.floor(random() * 16),
    }),
    check: (world, { from, frame, ...asked }, reply) => {
      const isWritten = changesSince(world, from).length > 0;
      if (asked.isLossShown || !isWritten) return;
      hidden++;
      expect({ frame, reply, ...asked }).toMatchObject({ isAskedAgain: true });
    },
  });
  expect(hidden).toBeGreaterThan(10);
}, 60_000);

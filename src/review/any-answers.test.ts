import { expect, test } from "bun:test";
import { type Random, seededRandom } from "../../dev/planning/generate.ts";
import {
  changeSomething,
  correctAll,
  openWorldWithQuestions,
  openWorldWithRoundQuestions,
  pick,
} from "../../dev/review/any-questions.ts";
import {
  compareMarks,
  isNamedIn,
  isToldBefore,
  type Written,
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
import type { ChangeEntry } from "../sync/journal.ts";
import type { Size } from "../prompts/canvas.ts";
import type { Row } from "../prompts/styled.ts";
import { BOARD } from "./wording.ts";

type Visit = {
  world: World;
  canvas: () => ScriptedCanvas;
  random: Random;
  cutOff: Written[];
};
type Asked = {
  cutOff: Written[];
  frame: string;
  from: number;
  isLossShown: boolean;
  isAskedAgain: boolean;
};
type Settings = {
  worlds?: number;
  open?: (random: Random) => Promise<World>;
  sizeFor?: (random: Random) => Size;
  meddle?: (world: World, random: Random) => Promise<void>;
  check: (world: World, asked: Asked, reply: string) => void;
};

const WORLDS = 160;
const WORLDS_WITH_ROUNDS = 400;
const MAX_ANSWERS = 4;
const VERY_TALL = 1000;
const NOT_USED = /your answer was not used|your answer changed nothing/i;
const WORDS = ["", "", "a", "bu", "gard", "te"];

async function answerEverywhere({
  worlds = WORLDS,
  open = openWorldWithQuestions,
  sizeFor,
  meddle,
  check,
}: Settings): Promise<Set<string>> {
  const resolutions = new Set<string>();
  for (let seed = 1; seed <= worlds; seed++) {
    const random = seededRandom(seed);
    const world = await open(random);
    const cutOff: Written[] = [];
    const visit: Visit = { world, random, canvas: () => canvas, cutOff };
    const canvas: ScriptedCanvas = new ScriptedCanvas(
      answerAtRandom(visit, meddle, check),
      sizeFor?.(random),
    );
    try {
      const { summary } = await walkThrough(world, [], { canvas });
      const lost = cutOff.filter((one) => !isNamedIn(summary, one));
      expect({ summary, lost }).toEqual({ summary, lost: [] });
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
  const { world, canvas, random, cutOff } = visit;
  for (let turn = 0; turn < MAX_ANSWERS; turn++) {
    yield* moveBy(random, 6);
    yield RETURN;
    yield* chooseAtRandom(visit);
    const asked: Asked = {
      cutOff,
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
  } else if (isAt("It is corrected")) await correctAll(world);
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

function checkMarks(
  world: World,
  { frame, from, cutOff }: Asked,
  reply: string,
) {
  const changes = changesSince(world, from);
  if (NOT_USED.test(reply)) return expect(changes).toEqual([]);
  const { unmarked, notWritten, links } = compareMarks(frame, changes);
  const notTold = links.filter((one) => !isToldBefore(frame, one));
  const notNamed = unmarked.filter((one) => !isNamedIn(reply, one));
  const [isFrameCut, isReplyCut] = [frame, reply].map((one) =>
    one.includes(BOARD.space),
  );
  if (isFrameCut) cutOff.push(...notTold);
  if (isReplyCut) cutOff.push(...notNamed);
  expect({
    frame,
    reply,
    notWritten,
    notNamed: isReplyCut ? [] : notNamed,
    notTold: isFrameCut ? [] : notTold,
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
}, 300_000);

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
}, 300_000);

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
}, 300_000);

const ROUND_KINDS: [string, (change: ChangeEntry) => boolean][] = [
  ["another Status", ({ round }) => round!.status !== round!.before.status],
  ["a replaced Goal", ({ round }) => round!.hasNewGoal === true],
  ["a new round", ({ round }) => round!.state === "open"],
  ["the end of a round", ({ round }) => round!.endedAt !== null],
  ["back to a round", ({ round }) => round!.isBack === true],
];

for (const isChanged of [false, true])
  test(`Rounds of repeating projects: what the screen marked is what is written, with the Status and a replaced Goal${isChanged ? ", or it is named, whatever was edited meanwhile" : ""}`, async () => {
    const reached = new Set<string>();
    const resolutions = await answerEverywhere({
      worlds: WORLDS_WITH_ROUNDS,
      open: openWorldWithRoundQuestions,
      ...(isChanged ? { meddle: changeSomething } : {}),
      check: (world, asked, reply) => {
        checkMarks(world, asked, reply);
        for (const change of changesSince(world, asked.from))
          for (const [kind, isIt] of ROUND_KINDS)
            if (change.round && isIt(change)) reached.add(kind);
      },
    });
    if (isChanged) return;
    for (const kind of ["link", "set-status", "retry"])
      expect(resolutions).toContain(kind);
    expect([...reached].toSorted()).toEqual(
      ROUND_KINDS.map(([kind]) => kind).toSorted(),
    );
  }, 300_000);

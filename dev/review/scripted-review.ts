import { startAnswer } from "../../src/agent/answer.ts";
import { Token } from "../../src/nocodb/token.ts";
import { type Choice, type Screen, STOP } from "../../src/prompts/terminal.ts";
import { type InLock, Review } from "../../src/review/review.ts";
import { walk } from "../../src/review/walk.ts";
import { WORDS } from "../../src/review/wording.ts";
import { KillSwitch } from "../sync/kill-switch.ts";
import type { World } from "../sync/test-sync.ts";

export type Reaction = string | typeof STOP | (() => Promise<unknown>);

type Options = {
  about?: string;
  kill?: KillSwitch;
  lock?: () => void;
  screen?: ScriptedScreen;
};

export const DECISIONS_PATH = "/home/you/prjsync-decisions.md";

export class ScriptedScreen implements Screen {
  readonly shown: string[] = [];
  readonly picked: string[] = [];
  readonly waited: string[] = [];
  readonly logged: string[] = [];
  isAsking = false;
  isStopped = false;
  readonly #script: Reaction[];
  readonly #about: string | undefined;

  constructor(script: Reaction[], about?: string) {
    this.#script = [...script];
    this.#about = about;
  }

  get text(): string {
    return this.shown.join("\n");
  }

  get left(): Reaction[] {
    return this.#script;
  }

  say(text: string): void {
    this.shown.push(text);
  }

  wait(text: string, ifStopped: string): void {
    this.waited.push(ifStopped);
    this.say(text);
  }

  async pick(
    question: string,
    choices: Choice[],
    marked: number,
  ): Promise<number | typeof STOP> {
    this.shown.push(
      question,
      ...choices.flatMap(({ label, detail }, index) => [
        `${index === marked ? ">" : " "} ${index + 1}  ${label}`,
        ...(detail ? [`       ${detail}`] : []),
      ]),
    );
    if (question === WORDS.whatToDo && !this.#isAboutIt())
      return choices.length - 1;
    const wanted = await this.#next();
    if (wanted === STOP) return STOP;
    const index = choices.findIndex(({ label, detail = "" }) =>
      `${label} ${detail}`.includes(wanted),
    );
    if (index === -1)
      throw new Error(`No choice holds "${wanted}":\n${this.text}`);
    this.picked.push(choices[index]!.label);
    this.shown.push(`=> ${index + 1}`);
    return index;
  }

  async type(question: string): Promise<string | typeof STOP> {
    this.shown.push(question);
    const typed = await this.#next();
    if (typed !== STOP) this.shown.push(`=> ${typed}`);
    return typed;
  }

  #isAboutIt(): boolean {
    const heading = this.shown.findLast((text) => text.startsWith("\n--- "));
    return !this.#about || heading!.includes(`---\n\n${this.#about}\n`);
  }

  async #next(): Promise<string | typeof STOP> {
    this.isAsking = true;
    let next = this.#script.shift();
    while (typeof next === "function") {
      await next();
      next = this.#script.shift();
    }
    this.isAsking = false;
    return next ?? STOP;
  }
}

export function openReview(
  world: World,
  { kill, lock = () => {} }: Options = {},
): Review {
  const inLock: InLock = async (work) => {
    lock();
    const parts = await world.parts(kill);
    return work(parts, await startAnswer(parts.records));
  };
  const token = new Token(world.nocodb.token);
  return new Review(inLock, (text) => token.hasPieceIn(text, 8), world.isTrial);
}

export async function walkThrough(
  world: World,
  script: Reaction[],
  options: Options = {},
): Promise<ScriptedScreen> {
  const { screen = new ScriptedScreen(script, options.about) } = options;
  const review = openReview(world, options);
  await walk({
    review,
    screen,
    decisionsFile: DECISIONS_PATH,
    isBusy: (error) => error instanceof Error && error.name === "BusyError",
    log: (message) => Promise.resolve(void screen.logged.push(message)),
  });
  return screen;
}

export async function walkUntilKilled(
  world: World,
  script: Reaction[],
  { point, about }: { point: number; about: string },
): Promise<string> {
  const kill = new KillSwitch(point);
  await Promise.race([
    walkThrough(world, script, { kill, about }),
    kill.killed.promise,
  ]);
  if (kill.passed.length !== point) throw new Error(`No point ${point}.`);
  return `${point}: ${kill.passed.at(-1)}`;
}

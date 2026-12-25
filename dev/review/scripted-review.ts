import { startAnswer } from "../../src/agent/answer.ts";
import { Token } from "../../src/nocodb/token.ts";
import type { Size } from "../../src/prompts/canvas.ts";
import { type InLock, Review } from "../../src/review/review.ts";
import { runReview } from "../../src/review/run-review.ts";
import { BOARD } from "../../src/review/wording.ts";
import { openWorldWithEveryIssue } from "../sync/every-issue.ts";
import { KillSwitch } from "../sync/kill-switch.ts";
import type { World } from "../sync/test-sync.ts";
import { ScriptedCanvas, type Script } from "./scripted-canvas.ts";

type Options = {
  kill?: KillSwitch;
  lock?: () => void;
  size?: Size;
  canvas?: ScriptedCanvas;
  mayFail?: boolean;
};
type Walked = {
  canvas: ScriptedCanvas;
  text: string;
  summary: string;
  logged: string[];
  failure: Error | null;
};

const DECISIONS_PATH = "/home/you/prjsync-decisions.md";

export async function withEveryIssue(
  work: (world: World) => Promise<void>,
  options: Parameters<typeof openWorldWithEveryIssue>[0] = {},
): Promise<void> {
  const world = await openWorldWithEveryIssue(options);
  try {
    await world.sync();
    await work(world);
  } finally {
    await world.nocodb.close();
  }
}

export function choicesOf(world: World): string[] {
  return world
    .journal()
    .flatMap((entry) =>
      entry.event === "chosen" ? [`${entry.resolution} by ${entry.by}`] : [],
    );
}

export function openReview(
  world: World,
  { kill, lock = () => {} }: Pick<Options, "kill" | "lock"> = {},
): Review {
  const inLock: InLock = async (work) => {
    lock();
    const parts = await world.parts(kill);
    return work(parts, await startAnswer(parts.records));
  };
  return new Review(inLock, secretsOf(world), world.isTrial);
}

export async function walkThrough(
  world: World,
  script: Script,
  options: Options = {},
): Promise<Walked> {
  const { canvas = new ScriptedCanvas(script, options.size) } = options;
  const isSecret = secretsOf(world);
  const logged: string[] = [];
  const said: string[] = [];
  const reviewing = runReview({
    review: openReview(world, options),
    canvas,
    isTrial: world.isTrial,
    decisionsFile: DECISIONS_PATH,
    hide: (text) => (isSecret(text) ? BOARD.hidden : text),
    isBusy: (error) => error instanceof Error && error.name === "BusyError",
    log: (message) => Promise.resolve(void logged.push(message)),
    say: (text) => void said.push(text),
  });
  const failure = await reviewing.then(
    () => null,
    (error: unknown) =>
      error instanceof Error ? error : new Error(String(error)),
  );
  const summary = said.join("\n");
  if (failure !== null && !options.mayFail) throw failure;
  if (!canvas.isClosed) throw new Error("The canvas was left open.");
  return {
    canvas,
    logged,
    failure,
    summary,
    text: `${canvas.text}\n${summary}`,
  };
}

export async function walkUntilKilled(
  world: World,
  script: Script,
  point: number,
): Promise<string> {
  const kill = new KillSwitch(point);
  await Promise.race([
    walkThrough(world, script, { kill }),
    kill.killed.promise,
  ]);
  if (kill.passed.length !== point) throw new Error(`No point ${point}.`);
  return `${point}: ${kill.passed.at(-1)}`;
}

function secretsOf(world: World): (text: string) => boolean {
  const token = new Token(world.nocodb.token);
  return (text) => token.hasPieceIn(text, 8);
}

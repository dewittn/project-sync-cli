import { startAnswer } from "../agent/answer.ts";
import { Failure } from "../failure.ts";
import { Interruption } from "../home/interruption.ts";
import { type Screen, Terminal } from "../prompts/terminal.ts";
import { type InLock, Review } from "../review/review.ts";
import { walk } from "../review/walk.ts";
import { WORDS } from "../review/wording.ts";
import type { Session } from "../session.ts";
import type { Settings } from "../settings/settings.ts";
import { describeTrial } from "../trial.ts";
import type { Command } from "./command.ts";
import { BusyError, isSecretFor, runLocked } from "./locked-run.ts";

const HELP = `Usage: prjsync review [options]

Goes through everything a sync or the agent left open, one question at a time,
and carries out what you choose. Every answer is saved when you give it, so you
can stop at any point with q and go on another day.

It needs a terminal. The questions the agent left for you come first.`;

export const reviewCommand: Command = {
  summary: "Go through what is waiting for you",
  help: HELP,
  options: {},
  async run(session) {
    if (!Terminal.isThere()) throw new Failure(WORDS.noTerminal);
    const settings = await session.loadSettings();
    const trial = describeTrial(settings);
    await withTerminal(settings, (screen) => {
      if (trial) screen.say(trial);
      return review(session, settings, screen);
    });
  },
};

export async function withTerminal<T>(
  settings: Settings,
  work: (screen: Screen) => Promise<T>,
): Promise<T> {
  using terminal = new Terminal(WORDS);
  const interruption = Interruption.watch(() => terminal.stop(), {
    more: ["SIGHUP"],
    endsOnSecond: false,
  });
  try {
    return await work(withoutToken(terminal, settings));
  } finally {
    interruption.release();
  }
}

export async function review(
  session: Session,
  settings: Settings,
  screen: Screen,
): Promise<void> {
  const { file } = await session.readDecisions(settings);
  const inLock: InLock = (work) =>
    runLocked(session, settings, {
      mustEditDecisions: true,
      isInReview: true,
      start: startAnswer,
      work,
    });
  await walk({
    review: new Review(inLock, isSecretFor(settings), settings.isTrial),
    screen,
    decisionsFile: file,
    isBusy: (error) => error instanceof BusyError,
    log: (message) => session.report.logWarning(message),
  });
}

function withoutToken(terminal: Terminal, settings: Settings): Screen {
  const isSecret = isSecretFor(settings);
  const check = (...texts: string[]) => {
    if (texts.some(isSecret)) throw new Failure(WORDS.hidden);
  };
  return {
    get isStopped() {
      return terminal.isStopped;
    },
    say(text) {
      check(text);
      terminal.say(text);
    },
    wait(text, ifStopped) {
      check(text);
      terminal.wait(text, ifStopped);
    },
    async pick(question, choices, marked) {
      check(
        question,
        ...choices.flatMap(({ label, detail = "" }) => [label, detail]),
      );
      return terminal.pick(question, choices, marked);
    },
    type: (question) => terminal.type(question),
  };
}

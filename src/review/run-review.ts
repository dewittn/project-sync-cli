import { describeError, Failure } from "../failure.ts";
import { withoutRequest } from "../nocodb/request-error.ts";
import { STOP, type Stop } from "../prompts/terminal.ts";
import type { Answer } from "./answers.ts";
import { answerItem, type Asking, BACK, readWhole } from "./ask.ts";
import { Board } from "./board.ts";
import { drawBoard, drawMessage, drawNotice } from "./draw.ts";
import type { Item, Review } from "./review.ts";
import {
  describeEnd,
  describeEndByFailure,
  describeFinished,
  describeProblem,
  sayNotice,
  sayOutcome,
  sayUnseen,
  WORDS,
} from "./wording.ts";

type Tools = Asking & {
  isTrial: boolean;
  isBusy: (error: unknown) => boolean;
  log: (message: string) => Promise<void>;
  say: (text: string) => void;
};

class Told {
  notice = "";
  readonly #kept: string[] = [];
  #unseen: string[] = [];

  tell(notice: string, unseen: string[] = []): void {
    this.notice = notice;
    this.#unseen = unseen;
  }

  goOn(): void {
    this.#kept.push(...this.#unseen);
    this.tell("");
  }

  all(): string {
    return [...this.#kept, this.notice].filter(Boolean).join("\n\n");
  }
}

export async function runReview(tools: Tools): Promise<void> {
  const { review, canvas, hide, say } = tools;
  const board = new Board(review, hide, tools.isTrial);
  const told = new Told();
  canvas.show(drawMessage(WORDS.loading), drawMessage(WORDS.stopsAfterReading));
  const finished = await load(tools);
  told.tell(finished.join("\n"), finished);
  board.refresh();
  if (!board.entries.length) {
    canvas.close();
    return say([told.all(), WORDS.nothingOpen].filter(Boolean).join("\n"));
  }
  try {
    await askAll(board, told, tools);
  } finally {
    canvas.close();
    say(summarize(board, told.all(), review));
  }
}

async function askAll(board: Board, told: Told, tools: Tools): Promise<void> {
  const { review, canvas } = tools;
  while (!canvas.isStopped && review.open > 0) {
    const id = await pickEntry(board, told.notice, tools);
    if (id === STOP) return;
    const item = review.itemOf(id);
    if (!item) return;
    told.goOn();
    const picked = await answerItem(item, tools);
    if (picked === STOP) return;
    if (picked === BACK) continue;
    if (picked.kind === "skip") board.leave(id);
    else await save(item, picked, board, told, tools);
  }
}

async function load({ review, hide }: Tools): Promise<string[]> {
  const finished = await review.load();
  return finished.map((one) =>
    hide(describeFinished(one, review.changedBy(one))),
  );
}

async function pickEntry(
  board: Board,
  notice: string,
  tools: Tools,
): Promise<string | Stop> {
  for (;;) {
    const pressed = await tools.canvas.ask<"choose" | "open" | Stop>(
      (size) => drawBoard(board, notice)(size),
      (key, answer) => {
        const pressed = board.press(key);
        if (pressed) answer(pressed === "end" ? STOP : pressed);
      },
    );
    if (pressed === STOP) return STOP;
    if (pressed === "choose") return board.pointer!;
    const read =
      notice && (await readWhole((width) => drawNotice(notice, width), tools));
    if (read === STOP) return STOP;
  }
}

async function save(
  item: Item,
  answer: Answer,
  board: Board,
  told: Told,
  tools: Tools,
): Promise<void> {
  const { review, canvas, isBusy, log, hide } = tools;
  canvas.show(
    drawBoard(board, "", WORDS.saving),
    drawBoard(board, WORDS.finishing, WORDS.saving),
  );
  try {
    const outcome = await review.answer(item, answer);
    const before = outcome.finishedBefore.map((one) =>
      hide(describeFinished(one, review.changedBy(one))),
    );
    const isDone =
      outcome.kind === "settled" &&
      outcome.choice.end.outcome === "done" &&
      !outcome.isStillOpen;
    if (isDone) board.finish(item.queued.id, sayOutcome(answer, outcome));
    board.refresh();
    const [notice, unseen] = [sayNotice(outcome), sayUnseen(item, outcome)];
    told.tell([...before, ...(notice ? [hide(notice)] : [])].join("\n"), [
      ...before,
      ...(unseen ? [hide(unseen)] : []),
    ]);
  } catch (error) {
    if (isBusy(error)) return told.tell(WORDS.busy);
    if (!(error instanceof Failure)) throw error;
    const { message } = describeError(error);
    await log(message);
    const problem = hide(describeProblem(message));
    told.tell(problem);
    const again = await loadAgain(tools, message);
    board.refresh();
    told.tell([problem, ...again].join("\n"), again);
  }
}

async function loadAgain(tools: Tools, reason: string): Promise<string[]> {
  tools.canvas.show(drawMessage(WORDS.tryAgain), drawMessage(WORDS.finishing));
  try {
    return await load(tools);
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    const { message } = describeError(error);
    await tools.log(message);
    const isSame = withoutRequest(message) === withoutRequest(reason);
    throw new Failure(describeEndByFailure(isSame ? null : message));
  }
}

function summarize(
  { entries }: Board,
  told: string,
  { answered, open }: Review,
): string {
  const done = entries.filter(({ state }) => state === "done");
  return [
    ...(told ? [told, ""] : []),
    ...done.map(({ title, outcome }) => `✓ ${title}: ${outcome}`),
    describeEnd(answered, open, open > 0),
  ].join("\n");
}

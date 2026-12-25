import { describeError, Failure } from "../failure.ts";
import { withoutRequest } from "../nocodb/request-error.ts";
import {
  type Choice,
  type Screen,
  STOP,
  type Stop,
} from "../prompts/terminal.ts";
import { isClosedStatus } from "../planning/status.ts";
import type { Answer, Step } from "./answers.ts";
import type { Item, Review } from "./review.ts";
import {
  AFTER_SEARCH,
  describeAnswer,
  describeEnd,
  describeEndByFailure,
  describeFinished,
  describeFound,
  describeIgnoring,
  describeItem,
  describeLink,
  describeProblem,
  describeRefusal,
  describeSearch,
  describeStep,
  IGNORE_OR_BACK,
  LINK_OR_BACK,
  WORDS,
} from "./wording.ts";

type Tools = {
  review: Review;
  screen: Screen;
  decisionsFile: string;
  isBusy: (error: unknown) => boolean;
  log: (message: string) => Promise<void>;
};
type Link = Answer & { kind: "link" | "link project" };

const BACK = Symbol("back");
type Back = typeof BACK;

export async function walk(tools: Tools): Promise<void> {
  const { review, screen } = tools;
  await load(tools, WORDS.loading, WORDS.stopsAfterReading);
  let item = review.next();
  if (!item) return screen.say(WORDS.nothingOpen);
  while (item && !screen.isStopped) {
    screen.say(`\n${describeItem(item)}\n`);
    const answer = await choose(item, tools);
    if (answer === STOP) break;
    if (answer.kind === "skip") review.skip(item);
    else await save(item, answer, tools);
    item = review.next();
  }
  screen.say(
    `\n${describeEnd(review.answered, review.open, item !== undefined)}`,
  );
}

async function load(
  { review, screen }: Tools,
  message: string,
  ifStopped: string,
): Promise<void> {
  screen.wait(message, ifStopped);
  for (const one of await review.load())
    screen.say(describeFinished(one, review.changedBy(one)));
}

async function loadAgain(tools: Tools, reason: string): Promise<void> {
  try {
    await load(tools, WORDS.tryAgain, WORDS.finishing);
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    const { message } = describeError(error);
    await tools.log(message);
    const isSame = withoutRequest(message) === withoutRequest(reason);
    const { answered } = tools.review;
    throw new Failure(describeEndByFailure(answered, isSame ? null : message));
  }
}

async function save(item: Item, answer: Answer, tools: Tools): Promise<void> {
  const { review, screen, isBusy, log } = tools;
  screen.wait(WORDS.saving, WORDS.finishing);
  try {
    const outcome = await review.answer(item, answer);
    for (const one of outcome.finishedBefore)
      screen.say(describeFinished(one, review.changedBy(one)));
    screen.say(describeAnswer(outcome));
  } catch (error) {
    if (isBusy(error)) return screen.say(WORDS.busy);
    if (!(error instanceof Failure)) throw error;
    const { message } = describeError(error);
    await log(message);
    screen.say(describeProblem(message));
    await loadAgain(tools, message);
  }
}

async function choose(
  item: Item,
  tools: Tools,
): Promise<Answer | { kind: "skip" } | Stop> {
  const { review, screen } = tools;
  const { steps } = item;
  const choices = steps.map((step) =>
    describeStep(
      item,
      step,
      step.kind === "link" && review.isIgnored(step.candidate.record),
    ),
  );
  for (;;) {
    const picked = await screen.pick(WORDS.whatToDo, choices, steps.length - 1);
    if (picked === STOP) return STOP;
    const answer = await complete(item, steps[picked]!, tools);
    if (answer !== BACK) return answer;
  }
}

async function complete(
  item: Item,
  step: Step,
  tools: Tools,
): Promise<Answer | { kind: "skip" } | Stop | Back> {
  const { review, screen } = tools;
  switch (step.kind) {
    case "skip":
      return { kind: "skip" };
    case "search":
      return search(item, tools);
    case "type a text":
      return typeText(tools);
    case "link":
    case "link project":
      return confirmLink(item, step, tools);
    case "ignore":
      return confirmIgnoring(item, step, tools);
    case "text": {
      const isUsable = review.problemWith(step.text) !== "secret";
      if (isUsable) return step;
      screen.say(WORDS.secret);
      return BACK;
    }
    default:
      return step;
  }
}

async function search(item: Item, tools: Tools): Promise<Answer | Stop | Back> {
  const { review, screen } = tools;
  for (;;) {
    const words = await screen.type(WORDS.search);
    if (words === STOP) return STOP;
    if (!words) return BACK;
    const result = review.search(item, words);
    const { found } = result;
    const text = describeSearch(result, words);
    if (!found.length) {
      screen.say(text);
      continue;
    }
    const choices = found.map((one) =>
      describeFound(
        item,
        one,
        one.canLink ? null : review.holderOf(one),
        review.isIgnored(one.record),
      ),
    );
    const picked = await screen.pick(
      text,
      [...choices, ...AFTER_SEARCH],
      choices.length,
    );
    if (picked === STOP) return STOP;
    if (picked === choices.length) continue;
    const candidate = found[picked];
    if (!candidate) return BACK;
    const answer = await confirmLink(item, { kind: "link", candidate }, tools);
    if (answer !== BACK) return answer;
  }
}

async function typeText({
  review,
  screen,
}: Tools): Promise<Answer | Stop | Back> {
  for (;;) {
    const text = await screen.type(WORDS.newText);
    if (text === STOP) return STOP;
    if (!text) return BACK;
    const problem = review.problemWith(text);
    if (!problem) return { kind: "text", text, from: "owner" };
    screen.say(problem === "secret" ? WORDS.secret : WORDS.noWords);
  }
}

async function confirmLink(
  item: Item,
  answer: Link,
  { review, screen }: Tools,
): Promise<Answer | Stop | Back> {
  const { issue } = item.queued;
  const isPair = answer.kind === "link project";
  const project = isPair ? answer.project : issue.project!;
  const record = isPair ? issue.record! : answer.candidate.record;
  const check = await review.check(item, answer);
  if (check.kind !== "possible") {
    screen.say(describeRefusal(check, record));
    return BACK;
  }
  const { overwrites, clears, passedOver, stopsIgnoring } = check;
  const isPlain =
    !clears.length &&
    !passedOver.length &&
    !stopsIgnoring &&
    !isClosedStatus(record.status);
  if (isPlain && !overwrites) return answer;
  return confirm(
    screen,
    describeLink(project, record, {
      ...check,
      holder: isPair ? null : answer.candidate.holder,
    }),
    LINK_OR_BACK,
    { ...answer, listed: check.changes },
  );
}

function confirmIgnoring(
  item: Item,
  answer: Answer & { kind: "ignore" },
  { screen, decisionsFile }: Tools,
): Promise<Answer | Stop | Back> {
  const question = describeIgnoring(item, answer.what, decisionsFile);
  return confirm(screen, question, IGNORE_OR_BACK, answer);
}

async function confirm(
  screen: Screen,
  question: string,
  choices: Choice[],
  answer: Answer,
): Promise<Answer | Stop | Back> {
  const picked = await screen.pick(question, choices, choices.length - 1);
  if (picked === STOP) return STOP;
  return picked === 0 ? answer : BACK;
}

import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { renderReply, type ReplyFormat } from "../../src/agent/render-reply.ts";
import { Failure } from "../../src/failure.ts";
import type { Answer } from "../cases/cases.ts";
import type { AskedCase } from "./asked-cases.ts";
import type { ChatAnswer, ChatRequest, ModelClient } from "./model-client.ts";

export type Rules = { label: string; text: string };

export type Question = {
  rules: Rules;
  format: ReplyFormat;
  request: ChatRequest;
  file: string;
} & ({ kind: "case"; asked: AskedCase; run: number } | { kind: "rules alone" });

export type SavedExchange = {
  case: string | null;
  isMadeUp: boolean | null;
  isHeldBack: boolean | null;
  ownersAnswer: Answer | null;
  rules: string;
  format: ReplyFormat;
  run: number | null;
  askedAt: string;
  seconds: number;
  request: ChatRequest;
  answer: ChatAnswer;
};

export const FORMATS: ReplyFormat[] = ["markdown", "json"];
export const RUNS = [1, 2, 3];

const MAX_ANSWER_TOKENS = 8192;
const HASH_LENGTH = 12;
const SLUG_LENGTH = 40;

export function listQuestions(
  cases: AskedCase[],
  rules: Rules[],
  frame: string,
  model: string,
): Question[] {
  const variants = rules.flatMap((one) =>
    FORMATS.map((format) => ({ rules: one, format })),
  );
  const buildRequest = (content: string, max_tokens: number): ChatRequest => ({
    model,
    messages: [
      { role: "system", content: frame.trim() },
      { role: "user", content },
    ],
    max_tokens,
  });
  const alone = variants.map(({ rules, format }): Question => {
    const reply = renderReply({ rules: rules.text }, format);
    const request = buildRequest(reply, 1);
    const file = `rules-alone.${format}.${hash(request)}.json`;
    return { kind: "rules alone", rules, format, request, file };
  });
  const about = RUNS.flatMap((run) =>
    cases.flatMap((asked) =>
      variants.map(({ rules, format }): Question => {
        const { name, view } = asked;
        const reply = renderReply({ rules: rules.text, issue: view }, format);
        const request = buildRequest(reply, MAX_ANSWER_TOKENS);
        const file = `${toSlug(name)}.${format}.${run}.${hash({ name, request })}.json`;
        return { kind: "case", asked, run, rules, format, request, file };
      }),
    ),
  );
  return cases.length ? [...alone, ...about] : [];
}

export async function askQuestion(
  client: ModelClient,
  question: Question,
): Promise<SavedExchange> {
  const { rules, format, request } = question;
  const about = question.kind === "case" ? question : null;
  const askedAt = new Date().toISOString();
  const started = performance.now();
  const answer = await client.ask(request);
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  return {
    case: about?.asked.name ?? null,
    isMadeUp: about?.asked.isMadeUp ?? null,
    isHeldBack: about?.asked.isHeldBack ?? null,
    ownersAnswer: about?.asked.source.answer ?? null,
    rules: rules.label,
    format,
    run: about?.run ?? null,
    askedAt,
    seconds,
    request,
    answer,
  };
}

export async function loadExchange(
  path: string,
): Promise<SavedExchange | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(text) as SavedExchange;
  } catch {
    throw new Failure(
      `The saved exchange ${path} can't be read. Delete it to ask again.`,
    );
  }
}

export async function saveExchange(
  path: string,
  exchange: SavedExchange,
): Promise<SavedExchange> {
  const unfinished = await writeUnfinished(
    path,
    `${JSON.stringify(exchange, null, 2)}\n`,
  );
  try {
    await link(unfinished, path);
    return exchange;
  } catch (error) {
    if ((error as { code?: string }).code !== "EEXIST") throw error;
    return (await loadExchange(path))!;
  } finally {
    await rm(unfinished);
  }
}

export async function writeWhole(path: string, text: string): Promise<void> {
  await rename(await writeUnfinished(path, text), path);
}

async function writeUnfinished(path: string, text: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  const unfinished = join(dirname(path), `.unfinished-${randomUUID()}`);
  await writeFile(unfinished, text);
  return unfinished;
}

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_LENGTH);
}

function hash(value: unknown): string {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, HASH_LENGTH);
}

import { errorCode, Failure } from "../../src/failure.ts";
import { type ModelSettings, readAddress } from "./settings.ts";

export type ChatRequest = {
  model: string;
  messages: { role: "system" | "user"; content: string }[];
  max_tokens: number;
};

export type ChatAnswer = {
  model: string | null;
  message: Record<string, unknown>;
  finishReason: string | null;
  promptTokens: number | null;
  answerTokens: number | null;
};

type Call = { path: string; timeoutMs: number; body?: ChatRequest };

const LIST_TIMEOUT_MS = 30_000;
const ANSWER_TIMEOUT_MS = 20 * 60_000;

export class ModelClient {
  readonly #address: URL;
  readonly #key: string;
  readonly #model: string;

  constructor({ address, key, model }: ModelSettings) {
    this.#address = readAddress(address.href);
    this.#key = key;
    this.#model = model;
  }

  async checkServed(): Promise<void> {
    const listed = (await this.#call({
      path: "models",
      timeoutMs: LIST_TIMEOUT_MS,
    })) as { data?: { id?: unknown }[] } | null;
    if (!Array.isArray(listed?.data))
      throw new Failure("The model server gave no list of models.");
    if (!listed.data.some((one) => one?.id === this.#model))
      throw this.#notServed();
  }

  async ask(body: ChatRequest): Promise<ChatAnswer> {
    const answer = (await this.#call({
      path: "chat/completions",
      timeoutMs: ANSWER_TIMEOUT_MS,
      body,
    })) as {
      model?: unknown;
      choices?: { message?: unknown; finish_reason?: unknown }[];
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    } | null;
    const choice = answer?.choices?.[0];
    if (!choice || typeof choice.message !== "object" || !choice.message)
      throw new Failure("The model server sent an answer without a message.");
    return {
      model: textOrNull(answer.model),
      message: choice.message as Record<string, unknown>,
      finishReason: textOrNull(choice.finish_reason),
      promptTokens: countOrNull(answer.usage?.prompt_tokens),
      answerTokens: countOrNull(answer.usage?.completion_tokens),
    };
  }

  async #call({ path, timeoutMs, body }: Call): Promise<unknown> {
    const response = await this.#send({ path, timeoutMs, body });
    const { status, answer } = response;
    if (status === 401 || status === 403)
      throw new Failure("The model server refused the key in OMLX_API_KEY.");
    if (status === 404 && body) throw this.#notServed();
    if (status !== 200)
      throw new Failure(`The model server answered with HTTP ${status}.`);
    const parsed = parseAnswer(answer);
    if (holdsText(parsed, this.#key))
      throw new Failure(
        "The model server's answer repeats the key, so it was not used or saved.",
      );
    return parsed;
  }

  async #send({ path, timeoutMs, body }: Call) {
    try {
      const response = await fetch(new URL(path, this.#address), {
        method: body ? "POST" : "GET",
        headers: {
          authorization: `Bearer ${this.#key}`,
          "content-type": "application/json",
        },
        body: body && JSON.stringify(body),
        redirect: "manual",
        proxy: false,
        timeout: timeoutMs,
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { status: response.status, answer: await response.text() };
    } catch (error) {
      if ((error as Error).name === "TimeoutError")
        throw new Failure(
          `The model server gave no answer in ${timeoutMs / 60_000} minutes.`,
        );
      throw new Failure(
        `The model server can't be reached at OMLX_BASE_URL (${errorCode(error)}).`,
      );
    }
  }

  #notServed(): Failure {
    return new Failure(
      `The model server does not serve the model "${this.#model}" from OMLX_MODEL.`,
    );
  }
}

function parseAnswer(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Failure("The model server's answer is not JSON.");
  }
}

function holdsText(value: unknown, text: string): boolean {
  if (typeof value === "string") return value.includes(text);
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(
    ([name, held]) => name.includes(text) || holdsText(held, text),
  );
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function countOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

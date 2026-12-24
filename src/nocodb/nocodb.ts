import { errorCode, Failure } from "../failure.ts";
import { IS_RELEASE } from "../release.ts";
import {
  describeRefusal,
  type Outcome,
  RequestError,
  type SentRequest,
  type Written,
} from "./request-error.ts";
import type { Token } from "./token.ts";

const TIMEOUT_MS = 30_000;
const THIS_MAC = ["127.0.0.1", "localhost", "[::1]"];

export type Progress = (message: string) => void;

export type Content<T> = {
  body?: unknown;
  fields?: string[];
  record?: string;
  written?: Written;
  isExpected: (answer: unknown) => answer is T;
};

const NOT_CONNECTED = ["ECONNREFUSED", "ENOTFOUND"];

export class NocoDb {
  readonly address: string;
  readonly #token: Token;
  readonly #progress: Progress;

  constructor(address: string, token: Token, progress: Progress = () => {}) {
    this.address = checkAddress(address);
    this.#token = token;
    this.#progress = progress;
  }

  async send<T>(
    method: string,
    path: string,
    { body, isExpected, written, ...about }: Content<T>,
  ): Promise<T> {
    const request = { method, url: this.address + path, ...about };
    const stop = (outcome: Outcome) =>
      new RequestError(request, {
        ...outcome,
        written: written ?? wasWritten(method, outcome),
      });
    const { status, text } = await this.#fetch(request, body).catch(
      (error: unknown) => {
        throw stop(describeNetworkFailure(error));
      },
    );
    this.#progress(`${method} ${request.url}: HTTP ${status}`);
    if (status >= 300 && status < 400)
      throw stop({
        problem: "the server answered with a redirect, which is refused",
        status,
      });
    if (status < 200 || status >= 300)
      throw stop(describeRefusal(status, text, this.#token, request.fields));

    const answer = parseAnswer(text);
    const problem = this.#findProblem(answer, isExpected);
    if (problem)
      throw stop({ problem, status, answer: `${text.length} characters` });
    return answer as T;
  }

  hasTokenPieceIn(text: string): boolean {
    return this.#token.hasPieceIn(text);
  }

  isTokenIn(data: unknown): boolean {
    return this.#token.isInAnswer(data);
  }

  #findProblem(
    answer: unknown,
    isExpected: (answer: unknown) => boolean,
  ): string | undefined {
    if (answer === undefined) return "the answer is not JSON";
    if (this.isTokenIn(answer))
      return "the answer repeats the token, so it is not used";
    if (!isExpected(answer))
      return "the answer is not what this request should get";
    return undefined;
  }

  async #fetch(
    request: SentRequest,
    body: unknown,
  ): Promise<{ status: number; text: string }> {
    const response = await fetch(request.url, {
      method: request.method,
      headers: {
        "content-type": "application/json",
        "xc-token": this.#token.reveal(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      proxy: false,
      verbose: false,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: response.status, text: await response.text() };
  }
}

function checkAddress(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  const isPlain =
    url &&
    ["http:", "https:"].includes(url.protocol) &&
    !(url.username || url.password || url.search || url.hash);
  if (!isPlain)
    throw new Failure(
      "The NocoDB address must look like https://host, without a login, a query or a fragment.",
    );
  if (!IS_RELEASE && !THIS_MAC.includes(url.hostname))
    throw new Failure(
      `The NocoDB address ${url.origin} is not on this Mac. Only a release build may connect to it.`,
    );
  return url.href.replace(/\/+$/, "");
}

function describeNetworkFailure(error: unknown): Outcome {
  if ((error as Error).name === "TimeoutError")
    return { problem: `no answer within ${TIMEOUT_MS / 1000} seconds` };
  const code = errorCode(error);
  return {
    problem: `the connection failed (${code})`,
    written: NOT_CONNECTED.includes(code) ? "no" : undefined,
  };
}

function wasWritten(method: string, outcome: Outcome): Written | undefined {
  if (method === "GET") return undefined;
  if (outcome.written) return outcome.written;
  const { status = 0 } = outcome;
  const isRefused = status >= 400 && status < 500 && status !== 408;
  return isRefused ? "no" : "maybe";
}

function parseAnswer(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

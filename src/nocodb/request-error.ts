import { Failure } from "../failure.ts";
import type { Token } from "./token.ts";

const CODE = /^ERR_[A-Z_]{1,60}$/;
const REQUEST = /\b(?:GET|POST|PATCH|DELETE) \S+ failed: (NocoDB )?/g;
const HIDDEN_CODE = "one that is not shown";

export type Written = "no" | "maybe" | "yes";

const WRITTEN_TEXT: Record<Written, string> = {
  no: " This was not written.",
  maybe: " It may have been written all the same.",
  yes: "",
};

export type SentRequest = {
  method: string;
  url: string;
  fields?: string[];
  record?: string;
};

export type Outcome = {
  problem: string;
  status?: number;
  code?: string;
  answer?: string;
  fieldsNamed?: string[];
  written?: Written;
};

export class RequestError extends Failure {
  override name = "RequestError";
  readonly request: SentRequest;
  readonly outcome: Outcome;

  constructor(request: SentRequest, outcome: Outcome, context = "") {
    const { problem, status, code, fieldsNamed = [], written } = outcome;
    const named = fieldsNamed.map((name) => `"${name}"`).join(", ");
    const reasons = [
      status && `HTTP ${status}`,
      code && `error code: ${code}`,
      named && `about ${named}`,
    ].filter(Boolean);
    const reason = reasons.length ? ` (${reasons.join(", ")})` : "";
    super(
      `${context}${request.method} ${request.url} failed: ${problem}${reason}.${written ? WRITTEN_TEXT[written] : ""}`,
    );
    this.request = request;
    this.outcome = outcome;
  }

  override get details(): Record<string, unknown> {
    return { ...this.request, ...this.outcome };
  }
}

export class NotSentError extends Failure {
  override name = "NotSentError";

  constructor(problem: string) {
    super(problem + WRITTEN_TEXT.no);
  }

  override get details(): Record<string, unknown> {
    return { written: "no" satisfies Written };
  }
}

export function withoutRequest(message: string): string {
  return message.replace(REQUEST, (_, isNamed?: string) =>
    isNamed ? "NocoDB " : "NocoDB: ",
  );
}

export function describeRefusal(
  status: number,
  text: string,
  token: Token,
  fields: string[] = [],
): Outcome {
  const body = parseObject(text);
  const reason = [body?.message, body?.msg].join(" ");
  return {
    problem: "NocoDB refused it",
    status,
    code: showableCode(body?.error, token),
    answer: `${text.length} characters of ${body ? "JSON" : "something other than a JSON object"}`,
    fieldsNamed: fields.filter(
      (name) => reason.includes(`"${name}"`) || reason.includes(`'${name}'`),
    ),
  };
}

function showableCode(code: unknown, token: Token): string | undefined {
  if (code === undefined) return undefined;
  const isShowable =
    typeof code === "string" && CODE.test(code) && !token.hasPieceIn(code);
  return isShowable ? code : HIDDEN_CODE;
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return undefined;
    return value as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

import type { ChatRequest } from "./model-client.ts";
import { type ModelSettings, readAddress } from "./settings.ts";

export const FAKE_KEY = "fake-key-7f3a91";
export const FAKE_MODEL = "fake-model-27B";

export type FakeModel = {
  answer: (request: ChatRequest, count: number) => unknown;
  models?: string[];
  usage?: (request: ChatRequest) => Record<string, number> | undefined;
};

export type Received = {
  path: string;
  authorization: string | null;
  body?: ChatRequest;
};

export async function withFakeModel<T>(
  { answer, models = [FAKE_MODEL], usage = countCharacters }: FakeModel,
  work: (settings: ModelSettings, received: Received[]) => Promise<T>,
): Promise<T> {
  const received: Received[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname: path } = new URL(request.url);
      const authorization = request.headers.get("authorization");
      if (authorization !== `Bearer ${FAKE_KEY}`) {
        received.push({ path, authorization });
        return new Response(`No access for ${authorization}`, { status: 401 });
      }
      if (path === "/v1/models") {
        received.push({ path, authorization });
        return Response.json({ data: models.map((id) => ({ id })) });
      }
      const body = (await request.json()) as ChatRequest;
      received.push({ path, authorization, body });
      const asked = received.filter((one) => one.body).length;
      const answered = await answer(body, asked);
      if (answered instanceof Response) return answered;
      return Response.json({
        model: body.model,
        choices: [
          {
            message:
              typeof answered === "string"
                ? { role: "assistant", content: answered }
                : answered,
            finish_reason: "stop",
          },
        ],
        usage: usage(body),
      });
    },
  });
  try {
    return await work(
      {
        address: readAddress(server.url.href),
        key: FAKE_KEY,
        model: FAKE_MODEL,
      },
      received,
    );
  } finally {
    await server.stop(true);
  }
}

function countCharacters({ messages }: ChatRequest): Record<string, number> {
  const length = messages.reduce((sum, { content }) => sum + content.length, 0);
  return { prompt_tokens: length, completion_tokens: 10 };
}

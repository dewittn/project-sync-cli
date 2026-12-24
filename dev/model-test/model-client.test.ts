import { expect, test } from "bun:test";
import { FAKE_KEY, FAKE_MODEL, withFakeModel } from "./fake-model.ts";
import { type ChatRequest, ModelClient } from "./model-client.ts";
import { readAddress, readArguments, readModelSettings } from "./settings.ts";

const ENV = {
  OMLX_BASE_URL: "http://127.0.0.1:8000/v1",
  OMLX_API_KEY: FAKE_KEY,
  OMLX_MODEL: FAKE_MODEL,
};
const REQUEST: ChatRequest = {
  model: FAKE_MODEL,
  messages: [{ role: "user", content: "Hello" }],
  max_tokens: 5,
};

async function messageOf(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => new Error("It did not fail."),
    (thrown: Error) => thrown,
  );
  expect(error.name).toBe("Failure");
  expect(Bun.inspect(error)).not.toContain(FAKE_KEY);
  expect(error.message).not.toContain("\n");
  return error.message;
}

test.each([
  ["http://127.0.0.1:8000", "http://127.0.0.1:8000/v1/"],
  ["http://127.0.0.1:8000/v1", "http://127.0.0.1:8000/v1/"],
  ["http://localhost:8000/v1/", "http://localhost:8000/v1/"],
  ["http://LOCALHOST/omlx", "http://localhost/omlx/v1/"],
])("%s is read as %s", (given, expected) => {
  expect(readAddress(given).href).toBe(expected);
});

test.each([
  "http://192.168.1.20:8000/v1",
  "https://models.example.com/v1",
  "http://localhost.example.com",
  ["http://127.0.0.1", "example.com/v1"].join("@"),
  ["http://127.0.0.1:x", "example.com/v1"].join("@"),
  "http://user:word@127.0.0.1/v1",
  "http://127.0.0.2:8000",
  "http://[::1]:8000",
  "http://0.0.0.0:8000",
  "ftp://localhost/v1",
  "localhost:8000",
  "nonsense",
])("the address %s is refused without repeating it", (given) => {
  const refused = () => readModelSettings({ ...ENV, OMLX_BASE_URL: given });
  expect(refused).toThrow("nothing was sent");
  expect(refused).not.toThrow(given);
});

test("the arguments are rules files and a limit", () => {
  expect(readArguments([])).toEqual({ rulesFiles: [], maxCases: Infinity });
  expect(readArguments(["a.md", "--cases", "3", "b.md"])).toEqual({
    rulesFiles: ["a.md", "b.md"],
    maxCases: 3,
  });
});

test.each([
  [["--cases", "0"], "whole number"],
  [["--cases", "2.5"], "whole number"],
  [["--cases=x"], "whole number"],
  [["--cases"], "Use: run.ts"],
  [["--limit", "3"], "Use: run.ts"],
])("the arguments %j are refused", (args, message) => {
  expect(() => readArguments(args)).toThrow(message);
});

test("a client can't be made for an address elsewhere", () => {
  const settings = {
    ...readModelSettings(ENV),
    address: new URL("http://example.com/v1/"),
  };
  expect(() => new ModelClient(settings)).toThrow("nothing was sent");
});

test.each(["OMLX_BASE_URL", "OMLX_API_KEY", "OMLX_MODEL"])(
  "a missing %s is named",
  (name) => {
    expect(() => readModelSettings({ ...ENV, [name]: " " })).toThrow(
      `${name} is not set.`,
    );
  },
);

test("a key that can't be sent, or that stands in the model's name, is refused without showing it", () => {
  for (const change of [
    { OMLX_API_KEY: `${FAKE_KEY}\nx` },
    { OMLX_MODEL: `m-${FAKE_KEY}` },
  ]) {
    const refused = () => readModelSettings({ ...ENV, ...change });
    expect(refused).toThrow("OMLX_");
    expect(refused).not.toThrow(FAKE_KEY);
  }
});

test("an answer comes back whole, with the counts", async () => {
  const message = { role: "assistant", content: "Hi", reasoning_content: "Hm" };
  await withFakeModel({ answer: () => message }, async (settings, received) => {
    const client = new ModelClient(settings);
    await client.checkServed();
    expect(await client.ask(REQUEST)).toEqual({
      model: FAKE_MODEL,
      message,
      finishReason: "stop",
      promptTokens: 5,
      answerTokens: 10,
    });
    expect(received.map(({ path }) => path)).toEqual([
      "/v1/models",
      "/v1/chat/completions",
    ]);
    expect(received[1]!.body).toEqual(REQUEST);
  });
});

test("a server that can't be reached is named, without the key", async () => {
  const settings = await withFakeModel(
    { answer: () => "" },
    async (used) => used,
  );
  expect(await messageOf(new ModelClient(settings).checkServed())).toContain(
    "can't be reached",
  );
});

test("a refused key and a model that isn't served are told apart", async () => {
  await withFakeModel(
    { answer: () => "", models: ["other"] },
    async (settings) => {
      const wrongKey = new ModelClient({ ...settings, key: "wrong-key" });
      expect(await messageOf(wrongKey.checkServed())).toContain(
        "refused the key",
      );
      expect(
        await messageOf(new ModelClient(settings).checkServed()),
      ).toContain(`does not serve the model "${FAKE_MODEL}"`);
    },
  );
});

test.each([
  [() => new Response("gone", { status: 404 }), "does not serve"],
  [() => new Response(`Trace: ${FAKE_KEY}`, { status: 500 }), "HTTP 500"],
  [() => new Response("<html>"), "not JSON"],
  [() => Response.json({ choices: [] }), "without a message"],
  [() => Response.json(null), "without a message"],
  [() => Response.redirect("http://example.com/", 307), "HTTP 307"],
  [() => `Your key is ${FAKE_KEY}`, "repeats the key"],
  [() => ({ content: "x", deep: [{ [FAKE_KEY]: 1 }] }), "repeats the key"],
])("the answer of %p stops the test", async (answer, expected) => {
  await withFakeModel({ answer }, async (settings) => {
    const message = await messageOf(new ModelClient(settings).ask(REQUEST));
    expect(message).toContain(expected);
  });
});

test("a proxy in the environment is not used", async () => {
  await withFakeModel({ answer: () => "Hi" }, async (settings, received) => {
    const previous = process.env.HTTP_PROXY;
    process.env.HTTP_PROXY = "http://127.0.0.1:1";
    try {
      await new ModelClient(settings).ask(REQUEST);
    } finally {
      if (previous === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = previous;
    }
    expect(received).toHaveLength(1);
  });
});

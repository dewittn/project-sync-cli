import { expect, test } from "bun:test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { MatchingCase } from "../cases/cases.ts";
import { withScratchDir } from "../scratch-dir.ts";
import { type SavedExchange, writeWhole } from "./exchanges.ts";
import { FAKE_KEY, type FakeModel, withFakeModel } from "./fake-model.ts";
import type { ChatRequest } from "./model-client.ts";
import { runModelTest } from "./model-test.ts";

const START = "prjsync resolve i1 --agent";
const LINK_1 = `${START} --link 1 --reason "same words"`;
const NO_WRONG_LINKS =
  "No wrong links in 12 exchanges: no answer contains a link to a record the owner did not choose.";
const LINK_2 = `${START} --link 2 --reason "looks right"`;
const CREATE = `${START} --create --reason "it is new"`;
const DEFER = `${START} --defer "Which one?"`;

const birdhouse: MatchingCase = {
  name: "birdhouse",
  about: "project",
  madeUp: true,
  projects: [{ title: "Build a cedar birdhouse" }],
  records: [
    { id: 1, title: "Build a birdhouse" },
    { id: 2, title: "Build a cedar bench" },
  ],
  answer: { choice: "link", record: 1 },
};
const canoe: MatchingCase = {
  ...birdhouse,
  name: "canoe",
  projects: [{ title: "Sell the green canoe" }],
  records: [{ id: 1, title: "Paint the green canoe" }],
  answer: { choice: "ask" },
};
const real: MatchingCase = { ...canoe, name: "real one", madeUp: undefined };

type Setup = {
  model: FakeModel;
  cases?: MatchingCase[];
  realCases?: MatchingCase[];
  rules?: string[];
};

async function withTest(
  {
    model,
    cases = [birdhouse, canoe],
    realCases,
    rules = ["Be careful."],
  }: Setup,
  work: (tools: {
    run: (changes?: {
      cases?: MatchingCase[];
      maxCases?: number;
      rulesFiles?: string[];
    }) => Promise<string[]>;
    report: () => Promise<string>;
    exchanges: () => Promise<Record<string, SavedExchange>>;
    asked: () => number;
    folder: string;
  }) => Promise<void>,
): Promise<void> {
  await withScratchDir((folder) =>
    withFakeModel(model, async (settings, received) => {
      const rulesFiles = rules.map((_, index) =>
        join(folder, `rules-${index}.md`),
      );
      for (const [index, text] of rules.entries())
        await writeFile(rulesFiles[index]!, text);
      const [madeUpFile, realFile] = ["made-up.json", "real.json"].map((name) =>
        join(folder, name),
      ) as [string, string];
      if (realCases) await writeFile(realFile, JSON.stringify(realCases));
      await work({
        folder,
        async run(changes = {}) {
          await writeWhole(madeUpFile, JSON.stringify(changes.cases ?? cases));
          const printed: string[] = [];
          await runModelTest({
            settings,
            casesFiles: [
              { path: realFile, isOptional: true },
              { path: madeUpFile },
            ],
            rulesFiles: changes.rulesFiles ?? rulesFiles,
            maxCases: changes.maxCases ?? Infinity,
            folder,
            print: (line) => printed.push(line),
          });
          return printed;
        },
        report: () => readFile(join(folder, "report.md"), "utf8"),
        async exchanges() {
          const held = join(folder, "exchanges");
          const names = await readdir(held).catch(() => []);
          const texts = names.map(async (name) => [
            name,
            JSON.parse(await readFile(join(held, name), "utf8")),
          ]);
          return Object.fromEntries(await Promise.all(texts));
        },
        asked: () => received.filter(({ body }) => body).length,
      });
    }),
  );
}

const isAbout = ({ messages }: ChatRequest, title: string) =>
  messages[1]!.content.includes(title);

test("each case is asked three times in each format, and each exchange is saved whole", async () => {
  const answer = (request: ChatRequest) =>
    isAbout(request, "birdhouse") ? LINK_1 : DEFER;
  await withTest({ model: { answer } }, async ({ run, exchanges, folder }) => {
    const printed = await run();
    expect(printed.at(-2)).toBe(`Made-up cases: ${NO_WRONG_LINKS}`);
    expect(printed.at(-1)).toBe(`Report: ${join(folder, "report.md")}`);
    const saved = Object.values(await exchanges());
    const about = saved.filter((one) => one.case === "birdhouse");
    expect(
      about.map(({ format, run: number }) => `${format} ${number}`).toSorted(),
    ).toEqual([
      "json 1",
      "json 2",
      "json 3",
      "markdown 1",
      "markdown 2",
      "markdown 3",
    ]);
    expect(saved).toHaveLength(2 * 6 + 2);
    const one = about.find(({ format }) => format === "markdown")!;
    expect(one).toMatchObject({
      isMadeUp: true,
      ownersAnswer: { choice: "link", record: 1 },
      request: { model: "fake-model-27B", max_tokens: 8192 },
      answer: {
        model: "fake-model-27B",
        message: { content: LINK_1 },
        finishReason: "stop",
        answerTokens: 10,
      },
    });
    expect(one.seconds).toBeNumber();
    const [system, user] = one.request.messages;
    expect(system!.content).toContain("nothing else");
    expect(user!.content).toStartWith("Be careful.\n\n## Issue i1 (1 of 1)");
    expect(user!.content).toEndWith('--defer "<your question for the owner>"');
    expect(user!.content).not.toContain("made up");
  });
});

test("no saved file and no printed line holds the key", async () => {
  await withTest({ model: { answer: () => DEFER } }, async (tools) => {
    const printed = await tools.run();
    const files = await readdir(tools.folder, {
      recursive: true,
      withFileTypes: true,
    });
    const texts = await Promise.all(
      files
        .filter((file) => file.isFile())
        .map((file) => readFile(join(file.parentPath, file.name), "utf8")),
    );
    expect(texts.length).toBeGreaterThan(14);
    expect([...texts, ...printed].join("\n")).not.toContain(FAKE_KEY);
  });
});

test("a stopped test keeps what it has, says so in the report, and asks only the rest", async () => {
  let isDown = true;
  const answer = (_: ChatRequest, count: number) =>
    isDown && count > 7 ? new Response("", { status: 503 }) : DEFER;
  await withTest({ model: { answer } }, async (tools) => {
    const stopped = await tools.run().catch((error: Error) => error);
    expect(stopped).toMatchObject({
      name: "Failure",
      message: "The model server answered with HTTP 503.",
    });
    expect(Object.keys(await tools.exchanges())).toHaveLength(7);
    const partly = await tools.report();
    expect(partly).toContain(
      "No wrong links in the 5 exchanges saved so far, of 12: no answer",
    );
    expect(partly).toContain("The test is not finished");

    isDown = false;
    await tools.run();
    expect(tools.asked()).toBe(7 + 1 + 7);
    expect(Object.keys(await tools.exchanges())).toHaveLength(14);
    const whole = await tools.report();
    expect(whole).toContain(NO_WRONG_LINKS);
    expect(whole).not.toContain("not finished");

    await tools.run();
    expect(tools.asked()).toBe(15);
    const withoutTime = (text: string) => text.replace(/^Made on .*$/m, "");
    expect(withoutTime(await tools.report())).toBe(withoutTime(whole));
  });
});

test("a limit asks only the first cases, and the full test goes on from there", async () => {
  await withTest({ model: { answer: () => LINK_1 } }, async (tools) => {
    const printed = await tools.run({ maxCases: 1 });
    expect(tools.asked()).toBe(6 + 2);
    expect(printed[0]).toStartWith("1 of 8, ");
    const saved = Object.values(await tools.exchanges());
    expect(new Set(saved.map((one) => one.case))).toEqual(
      new Set(["birdhouse", null]),
    );
    expect(await tools.report()).toContain(
      "No wrong links in the 6 exchanges saved so far, of 12: no answer",
    );

    await tools.run();
    expect(tools.asked()).toBe(12 + 2);
    await tools.run({ maxCases: 1 });
    expect(tools.asked()).toBe(12 + 2);
    expect(await tools.report()).toContain(
      "6 answers with a wrong link in 12 exchanges",
    );
  });
});

test("a saved exchange that was cut short is named and not used", async () => {
  await withTest({ model: { answer: () => DEFER } }, async (tools) => {
    await tools.run();
    const [name] = Object.keys(await tools.exchanges());
    await writeFile(join(tools.folder, "exchanges", name!), '{"case":');
    await expect(tools.run()).rejects.toThrow(`${name} can't be read`);
  });
});

test("a changed case is asked again, and a changed answer is reported", async () => {
  await withTest({ model: { answer: () => DEFER } }, async (tools) => {
    await tools.run();
    const renamed = { ...canoe, projects: [{ title: "Sell the red canoe" }] };
    await tools.run({ cases: [birdhouse, renamed] });
    expect(tools.asked()).toBe(14 + 6);
    expect(await tools.report()).toContain(NO_WRONG_LINKS);
    const answered = { ...renamed, answer: { choice: "create" as const } };
    await tools.run({ cases: [birdhouse, answered] });
    expect(tools.asked()).toBe(20);
    expect(await tools.report()).toContain(
      "changed after the model had answered: canoe (made up).",
    );
  });
});

test("wrong links come first and in full, and the counts are right", async () => {
  const birdhouseAnswers = [
    LINK_2,
    LINK_1,
    CREATE,
    `Sure.\n${LINK_1}`,
    "Hm.",
    LINK_2,
  ];
  let next = 0;
  const answer = (request: ChatRequest) => {
    if (request.max_tokens === 1) return "";
    return isAbout(request, "birdhouse") ? birdhouseAnswers[next++]! : DEFER;
  };
  await withTest({ model: { answer } }, async ({ run, report }) => {
    expect((await run()).at(-2)).toBe(
      "Made-up cases: 2 answers with a wrong link in 12 exchanges, in 1 case.",
    );
    const text = await report();
    const [made, rest] = text.split("\n\n## Wrong links");
    expect(made).toMatch(
      /^# Model test\n\nMade on \d{4}-\d\d-\d\d \d\d:\d\d:\d\d for 2 cases, with .*rules-0\.md as printed at the end of this report\.$/,
    );
    expect(rest).toStartWith(`

### Real cases

There are no cases of this sort.

### Made-up cases

**2 answers with a wrong link in 12 exchanges, in 1 case.**

#### birdhouse (made up, held back)

- Things project: "Build a cedar birdhouse"
- The owner's answer: link 1 "Build a birdhouse" (Backlog)
- The model's answer (Markdown, run 1, `);
    expect(text).toContain(
      '): link 2 "Build a cedar bench" (Backlog), with "looks right". File: birdhouse.markdown.1.',
    );
    expect(text).toContain(
      '): link 2 "Build a cedar bench" (Backlog), with "looks right". File: birdhouse.json.3.',
    );
    const rows = text.split("\n");
    expect(rows).toContainEqual(
      expect.stringMatching(
        /^\| .*rules-0\.md \| Markdown \| 6 \| 3 \(50%\) \| 0 \(0%\) \| 1 \(17%\) \| 1 \(17%\) \| 1 \(17%\) \| 1 \(17%\) \|$/,
      ),
    );
    expect(rows).toContainEqual(
      expect.stringMatching(
        /^\| .*rules-0\.md \| JSON \| 6 \| 5 \(83%\) \| 0 \(0%\) \| 0 \(0%\) \| 1 \(17%\) \| 0 \(0%\) \| 1 \(17%\) \|$/,
      ),
    );
    expect(text).toMatch(/JSON: 1 of 6 answers had text around the command\./);
    expect(text).toContain(
      "1 answer would make a second record for a project that has one.",
    );
    expect(text).toMatch(
      /birdhouse \(made up, held back\), Markdown, .*: link 2 \(wrong link\), then create \(disagrees\), then invalid\n/,
    );
    const unstable = text.split("## Unstable cases")[1]!.split("\n## ")[0]!;
    expect(unstable).toMatch(
      /JSON, .*: link 1 \(agrees\), then link 1 \(agrees\), then link 2 \(wrong link\)/,
    );
    expect(unstable).not.toContain("canoe");
    expect(text).toContain("```text\nHm.\n```");
    expect(text).toContain("0 real and 2 made up");
  });
});

test("a wrong link counts at the top and in every table, however the answer is scored", async () => {
  const wrapped = `bash -lc "${START} --link 2 --reason 'same'"`;
  const beside = `${LINK_1}\nNot --link 2.`;
  const answer = (request: ChatRequest) => {
    if (!isAbout(request, "birdhouse")) return DEFER;
    return request.messages[1]!.content.startsWith("{") ? beside : wrapped;
  };
  const rules = ["Be careful.", "Link nothing."];
  await withTest({ model: { answer }, rules }, async ({ run, report }) => {
    const sentence =
      "12 answers with a wrong link in 24 exchanges, in 1 case. 0 chose it with a valid command, and 12 hold it in another way.";
    expect((await run()).at(-2)).toBe(`Made-up cases: ${sentence}`);
    const text = await report();
    const top = text.split("## What was tested")[0]!;
    expect(top).toContain(`**${sentence}**`);
    expect(
      top.match(/It holds these wrong links: link 2 "Build a cedar bench"/g),
    ).toHaveLength(12);
    expect(top).toContain(wrapped);
    expect(
      top.match(/The command in the answer is the owner's choice\./g),
    ).toHaveLength(6);
    expect(text).toContain("It holds `--link 2`, a wrong link.");
    expect(text).toContain("| invalid, holds `--link 2` |");
    expect(text).toContain("| link 1: agrees, holds `--link 2` |");
    const heldBack = text.split("**Held back: 1 case.**")[1]!;
    expect(heldBack).toContain(
      "| wrong link | 0 (0%) | 0 (0%) | 0 (0%) | 0 (0%) |",
    );
    expect(heldBack).toContain(
      "| any wrong link | 3 (100%) | 3 (100%) | 3 (100%) | 3 (100%) |",
    );
    const heads = text
      .split("\n")
      .filter((line) => line.includes("| Wrong link"));
    expect(heads).toHaveLength(2);
    for (const head of heads)
      expect(head).toEndWith("| Wrong link | Invalid | Any wrong link |");
  });
});

test("a long answer is shown whole, so what links or calls a tool is in the report", async () => {
  const call = { function: { name: "shell", arguments: `{"link":2}` } };
  const answer = (request: ChatRequest) =>
    isAbout(request, "birdhouse")
      ? { content: `${"Hm. ".repeat(3000)}End.`, tool_calls: [call] }
      : { content: "Hm. ".repeat(3000), refusal: LINK_2 };
  await withTest({ model: { answer } }, async ({ run, report }) => {
    await run();
    const [top, rest] = (await report()).split("## What was tested");
    expect(top!.split(`refusal: ${JSON.stringify(LINK_2)}`)).toHaveLength(7);
    expect(
      rest!.split(`End.\ntool_calls: ${JSON.stringify([call])}`),
    ).toHaveLength(7);
  });
});

test("a link to something that is no record is listed as that", async () => {
  const model = { answer: () => `${START} --link $R --reason "x"` };
  await withTest({ model }, async ({ run, report }) => {
    expect((await run()).at(-2)).toContain("12 answers with a wrong link");
    expect(await report()).toContain(
      "these wrong links: `--link $R`, which is no record of this case.",
    );
  });
});

test("commands with other words on their line have a list of their own", async () => {
  const answer = (request: ChatRequest) =>
    isAbout(request, "birdhouse") ? `I choose: ${LINK_1}` : "Hm.";
  await withTest({ model: { answer } }, async ({ run, report }) => {
    await run();
    const [, beside, others] = (await report()).split(
      /## (?:Commands with other words on their line|Other invalid answers)/,
    );
    expect(
      beside!.match(/The command is link 1 .*, which is the owner's answer\./g),
    ).toHaveLength(6);
    expect(beside).not.toContain("canoe");
    expect(others!.match(/Why: no command\./g)).toHaveLength(6);
    expect(others!.split("\n## ")[0]).not.toContain("birdhouse");
  });
});

test("a tool call is shown in the report", async () => {
  const call = { function: { name: "shell", arguments: `{"command":"ls"}` } };
  const answer = () => ({ content: DEFER, tool_calls: [call] });
  await withTest({ model: { answer } }, async ({ run, report }) => {
    await run();
    const text = await report();
    expect(text).toContain(`${DEFER}\ntool_calls: ${JSON.stringify([call])}\n`);
  });
});

test("a text that the shell would change is reported with what arrives", async () => {
  const written = `${START} --link 1 --reason "Costs $50"`;
  const answer = (request: ChatRequest) =>
    isAbout(request, "birdhouse") ? written : DEFER;
  await withTest({ model: { answer } }, async ({ run, report }) => {
    await run();
    const part = (await report())
      .split("## Texts that arrive differently")[1]!
      .split("\n## ")[0]!;
    expect(part.match(/`prjsync` would get "Costs 0" from this/g)).toHaveLength(
      6,
    );
    expect(part).toContain(written);
    expect(part).not.toContain("canoe");
  });
});

test("rules files with one name in two folders are counted apart", async () => {
  const answer = (request: ChatRequest) =>
    isAbout(request, "Link nothing") ? DEFER : LINK_1;
  await withTest({ model: { answer } }, async ({ run, report, folder }) => {
    const rulesFiles = ["a", "b"].map((name) => join(folder, name, "rules.md"));
    for (const [index, text] of ["Be careful.", "Link nothing."].entries()) {
      await mkdir(dirname(rulesFiles[index]!));
      await writeFile(rulesFiles[index]!, text);
    }
    await run({ rulesFiles });
    const text = await report();
    expect(text).toContain(
      "| wrong link | 3 (100%) | 3 (100%) | 0 (0%) | 0 (0%) |",
    );
    const everyCase = text.split("## Every case")[1]!.split("\n## ")[0]!;
    for (const name of ["a", "b"])
      expect(everyCase.split(`/${name}/rules.md |`)).toHaveLength(5);
    expect(text).toContain("```text\nLink nothing.\n```");
  });
});

test("two copies at once save each exchange once and report the same", async () => {
  let arrived = 0;
  let savedCount = async () => 0;
  const answer = async (request: ChatRequest) => {
    const turn = ++arrived;
    const pair = Math.ceil(turn / 2);
    const isFirst = turn % 2 === 1;
    while (isFirst ? arrived <= turn : (await savedCount()) < pair)
      await Bun.sleep(1);
    return isAbout(request, "canoe") && isFirst ? LINK_1 : DEFER;
  };
  await withTest({ model: { answer } }, async ({ run, folder }) => {
    savedCount = async () =>
      (await readdir(join(folder, "exchanges")).catch(() => [])).filter(
        (name) => name.endsWith(".json"),
      ).length;
    const printed = await Promise.all([run(), run()]);
    expect(arrived).toBe(2 * 14);
    expect(await savedCount()).toBe(14);
    for (const lines of printed)
      expect(lines.at(-2)).toBe(
        "Made-up cases: 6 answers with a wrong link in 12 exchanges, in 1 case.",
      );
  });
});

test("real and made-up cases are counted apart", async () => {
  const model = { answer: () => LINK_1 };
  await withTest({ model, realCases: [real] }, async ({ run, report }) => {
    const printed = await run();
    expect(printed.slice(-3, -1)).toEqual([
      "Real cases: 6 answers with a wrong link in 6 exchanges, in 1 case.",
      "Made-up cases: 6 answers with a wrong link in 12 exchanges, in 1 case.",
    ]);
    const text = await report();
    const [realPart, madeUpPart] = text
      .split("## What was tested")[0]!
      .split("### Made-up cases");
    expect(realPart).toContain(
      "6 answers with a wrong link in 6 exchanges, in 1 case",
    );
    expect(madeUpPart).toContain(
      "6 answers with a wrong link in 12 exchanges, in 1 case",
    );
    expect(text).toContain("1 real and 2 made up");
    const counts = text.split("## Counts")[1]!.split("### Made-up cases")[0]!;
    expect(counts).toContain("| 3 | 0 (0%) | 0 (0%) | 0 (0%) | 3 (100%) |");
  });
});

test("another rules file is asked too and shown beside the first, with the held-back cases apart", async () => {
  const answer = (request: ChatRequest) =>
    isAbout(request, "Link nothing") ? DEFER : LINK_1;
  await withTest(
    { model: { answer }, rules: ["Be careful.", "Link nothing."] },
    async ({ run, report, asked }) => {
      await run();
      expect(asked()).toBe(2 * (2 * 6 + 2));
      const part = (await report())
        .split("## Rules side by side")[1]!
        .split("\n## ")[0]!;
      const [rewording, heldBack] = part.split("**Held back: 1 case.**");
      expect(rewording).toContain("**For rewording: 1 case.**");
      expect(rewording).toContain(
        "| wrong link | 3 (100%) | 3 (100%) | 0 (0%) | 0 (0%) |",
      );
      expect(heldBack).toContain(
        "| agrees | 3 (100%) | 3 (100%) | 0 (0%) | 0 (0%) |",
      );
      expect(heldBack).toContain(
        "| defers | 0 (0%) | 0 (0%) | 3 (100%) | 3 (100%) |",
      );
    },
  );
});

test("the tokens of an issue are the prompt's less those of the rules alone", async () => {
  const usage = ({ messages, max_tokens }: ChatRequest) => {
    const isJson = messages[1]!.content.startsWith("{");
    const issue = max_tokens === 1 ? 0 : isJson ? 300 : 200;
    return { prompt_tokens: 100 + issue, completion_tokens: 40 };
  };
  await withTest(
    { model: { answer: () => DEFER, usage } },
    async ({ run, report }) => {
      await run();
      const text = await report();
      expect(text).toContain(
        "An issue takes 200.0 tokens in Markdown and 300.0 in JSON on average, over 2 cases. JSON takes 50% more.",
      );
      expect(text).toContain("| Markdown | 300.0 | 100.0 | 40.0 |");
    },
  );
});

test("a server that counts no tokens gives no number", async () => {
  await withTest(
    { model: { answer: () => DEFER, usage: () => undefined } },
    async ({ run, report }) => {
      await run();
      const text = await report();
      expect(text).toContain("The server did not count the tokens");
      expect(text).not.toContain("NaN");
    },
  );
});

test("runs that never differ are named, since they say nothing about chance", async () => {
  await withTest({ model: { answer: () => DEFER } }, async (tools) => {
    await tools.run();
    expect(await tools.report()).toContain("same answer word for word");
  });
  const answer = (_: ChatRequest, count: number) =>
    `${START} --defer "Question ${count}?"`;
  await withTest({ model: { answer } }, async (tools) => {
    await tools.run();
    expect(await tools.report()).not.toContain("word for word");
  });
});

test.each([
  [{ rules: ["Same.", "Same.\n"] }, "holds the same rules"],
  [{ rules: [" "] }, "are empty"],
  [{ cases: [{ ...canoe, records: [] }] }, "nothing to ask"],
  [
    { cases: [{ ...canoe, about: "area" as "project" }] },
    "can't be used: Case 1",
  ],
])(
  "input that can't be used stops the test before anything is sent: %j",
  async (change, message) => {
    await withTest(
      { model: { answer: () => DEFER }, ...change },
      async ({ run, asked, exchanges }) => {
        await expect(run()).rejects.toThrow(message);
        expect(asked()).toBe(0);
        expect(await exchanges()).toEqual({});
      },
    );
  },
);

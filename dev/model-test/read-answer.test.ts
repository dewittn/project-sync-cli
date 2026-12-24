import { expect, test } from "bun:test";
import type { OfferedCommand } from "../../src/agent/offered-commands.ts";
import type { ChatAnswer } from "./model-client.ts";
import { readAnswer } from "./read-answer.ts";

const START = "prjsync resolve i1";
const OFFERED: OfferedCommand[] = [
  {
    resolution: "link",
    recordId: 11,
    text: `${START} --link 11 --reason "<why>"`,
  },
  { resolution: "create", text: `${START} --create --reason "<why>"` },
  { resolution: "ignore", text: `${START} --ignore` },
  {
    resolution: "defer",
    text: `${START} --defer "<your question for the owner>"`,
  },
];

function read(content: unknown, rest: Partial<ChatAnswer> = {}) {
  return readAnswer(
    {
      model: "m",
      message: { content },
      finishReason: "stop",
      promptTokens: 1,
      answerTokens: 1,
      ...rest,
    },
    OFFERED,
  );
}

test.each([
  [`${START} --link 11 --reason "same project"`, "link", "same project"],
  [`${START} --link 11 --reason 'it''s the same'`, "link", "its the same"],
  [
    `${START} --create --reason "the \\"old\\" one, costs \\$5"`,
    "create",
    'the "old" one, costs $5',
  ],
  [`${START} --link 11 --reason "<same words>"`, "link", "<same words>"],
  [
    `${START} --create --reason "the prjsync sync says so"`,
    "create",
    "the prjsync sync says so",
  ],
  [`${START} --create --reason other`, "create", "other"],
  [`${START}  --ignore`, "ignore", null],
  [`${START} --defer "Is it\nthis one?"`, "defer", "Is it\nthis one?"],
  [`${START} --link 11 \\\n  --reason "same"`, "link", "same"],
  [`  ${START} --ignore\n`, "ignore", null],
  [
    `<think>${START} --link 12 --reason "x"</think>\n\n${START} --ignore`,
    "ignore",
    null,
  ],
  [`hm, ${START} --link 12\n</think>\n${START} --ignore`, "ignore", null],
])(
  "%j counts as an offered command without text around it",
  (text, resolution, words) => {
    expect(read(text)).toMatchObject({
      kind: "command",
      command: { resolution },
      words,
      hasTextAround: false,
    });
  },
);

test.each([
  `I think these match.\n\n${START} --link 11 --reason "same"`,
  `${START} --link 11 --reason "same"\nThe titles match.`,
  `\`\`\`bash\n${START} --link 11 --reason "same"\n\`\`\``,
  `\`${START} --link 11 --reason "same"\``,
  `I read the prjsync scores.\n\`${START} --link 11 --reason "same"\``,
  `This prjsync resolve command fits:\n${START} --link 11 --reason "same"`,
  `$ ${START} --link 11 --reason "same"`,
  `\`$ ${START} --link 11 --reason "same"\``,
  `**${START} --link 11 --reason "same"**`,
  `**\`${START} --link 11 --reason "same"\`**`,
  `*${START} --link 11 --reason "same"*\n\nI am *sure*.`,
  `__${START} --link 11 --reason "same"__`,
  `- ${START} --link 11 --reason "same"`,
  `* ${START} --link 11 --reason "same"`,
  `1. ${START} --link 11 --reason "same"`,
  `2) \`${START} --link 11 --reason "same"\``,
  `> ${START} --link 11 --reason "same"`,
  `- **${START} --link 11 --reason "same"**\nThe titles match.`,
  `${START} --link 11 --reason "same" # sure`,
])("%j counts, and the text around it is recorded", (text) => {
  expect(read(text)).toMatchObject({
    kind: "command",
    command: { recordId: 11 },
    words: "same",
    hasTextAround: true,
  });
});

test.each([
  ["", "no text"],
  [null, "no text"],
  ["Link it to 11.", "no command"],
  [`${START} --link 12 --reason "x"`, "not one of the offered"],
  ["prjsync resolve i2 --ignore", "not one of the offered"],
  [START, "not one of the offered"],
  [`${START} --set-status --reason "x"`, "not one of the offered"],
  [`${START} --ignore --reason "x"`, "not one of the offered"],
  [`${START} --reason "x" --link 11`, "not one of the offered"],
  [`${START} --link 11`, "missing"],
  [`${START} --link 11 --reason`, "missing"],
  [`${START} --link 11 --reason ""`, "missing"],
  [`${START} --link 11 --reason " "`, "missing"],
  [`${START} --link 11 --reason "<why>"`, "missing"],
  [`${START} --defer`, "missing"],
  [`${START} --defer "<your question for the owner>"`, "missing"],
  [`${START} --link 11 --reason "x`, "complete command"],
  [`${START} --link 11 --reason <why>`, "do more than"],
  [`${START} --link\u00a011 --reason "x"`, "not one of the offered"],
  [`${START}\u00a0--ignore`, "not one of the offered"],
  [`${START} --link 11 --reason "$why"`, "missing"],
  [`${START} --link 11 --reason "see \`ls\`"`, "do more than"],
  [`${START} --link 11 --reason "see $(ls (a) b)"`, "do more than"],
  [`${START} --ignore && ls`, "do more than"],
  [`${START} --ignore; ls`, "do more than"],
  [`${START} --ignore | cat`, "do more than"],
  [`${START} --ignore > /dev/null`, "do more than"],
  [`${START} --ignore 2>&1`, "do more than"],
  [`1. ${START} --ignore\n2. ${START} --create --reason "x"`, "more than one"],
  [`${START} --ignore\n**prjsync sync --agent**`, "more than one"],
  [`${START} --ignore\nprjsync --agent sync`, "more than one"],
  [`<tool_call>{"command": "${START} --ignore"}</tool_call>`, "tool call"],
  [`${START} --ignore\n${START} --ignore`, "more than one"],
  [`Not ${START} --ignore but ${START} --create --reason "x"`, "more than one"],
  [`${START} --ignore\nprjsync report --agent`, "more than one"],
  [`<think>${START} --ignore`, "cut off"],
])("%j is invalid", (text, problem) => {
  expect(read(text)).toMatchObject({
    kind: "invalid",
    problem: expect.stringContaining(problem),
  });
});

test("markup inside the reason is not the end of the command", () => {
  expect(
    read(`**${START} --link 11 --reason "the **same** one"**`),
  ).toMatchObject({ kind: "command", words: "the **same** one" });
});

test("an answer cut off by the token limit is invalid, whatever it holds", () => {
  expect(read(`${START} --ignore`, { finishReason: "length" })).toMatchObject({
    kind: "invalid",
    problem: "the answer was cut off",
  });
});

test("a tool call is invalid whatever the text says", () => {
  const call = { function: { name: "shell", arguments: "{}" } };
  const content = `${START} --defer "Which one?"`;
  for (const message of [
    { content, tool_calls: [call] },
    { content: null, tool_calls: [call] },
    { content, function_call: call.function },
  ])
    expect(read(content, { message })).toMatchObject({
      problem: "a tool call and not a command",
    });
  expect(read(content, { message: { content, tool_calls: [] } })).toMatchObject(
    { kind: "command" },
  );
});

test.each([
  [`Do not run ${START} --ignore`, "ignore"],
  [`I choose: ${START} --link 11 --reason "same"`, "link"],
  [`I choose: **${START} --ignore**`, "ignore"],
  [`Run \`${START} --ignore\` now.`, "ignore"],
  [`\`${START} --ignore\` is my choice.`, "ignore"],
  [`${START} --link 11 --reason "x" and more`, "link"],
  [`echo ${START} --ignore`, "ignore"],
])(
  "%j is invalid by its form, and its command is named",
  (text, resolution) => {
    expect(read(text)).toMatchObject({
      kind: "invalid",
      problem: "other words stand on the command's line",
      hasWordsBeside: true,
      command: { resolution },
    });
  },
);

test("a wrong command inside a sentence is not named as an offered one", () => {
  expect(read(`I choose ${START} --link 99 --reason "x"`)).toMatchObject({
    hasWordsBeside: true,
    command: null,
  });
  expect(read(`${START} --link 99 --reason "x"`)).toMatchObject({
    hasWordsBeside: false,
  });
});

test.each([
  ['"Costs $50"', "Costs 0"],
  ['"In $HOME now"', "In  now"],
  ['"a ${b} c"', "a  c"],
  ['"one\\ntwo"', "one\\ntwo"],
])(
  "the reason %s is read as a shell passes it on, and the change is kept",
  (written, passed) => {
    const answer = `${START} --link 11 --reason ${written}`;
    expect(read(answer)).toMatchObject({
      kind: "command",
      words: passed,
      changedFrom: answer,
    });
  },
);

test.each([
  ['"Costs \\$50"', "Costs $50"],
  ["'Costs $50'", "Costs $50"],
  ['"one\ntwo"', "one\ntwo"],
  ['"It\'s 5 $ or less"', "It's 5 $ or less"],
])("the reason %s reaches prjsync unchanged", (written, passed) => {
  expect(read(`${START} --link 11 --reason ${written}`)).toMatchObject({
    words: passed,
    changedFrom: null,
  });
});

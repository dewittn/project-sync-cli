import { expect, test } from "bun:test";
import { findLinks } from "./find-links.ts";

const LINK = "prjsync resolve i1 --link 12";
const LINK_12 = `${LINK} --reason "same"`;

function linksIn(message: Record<string, unknown>) {
  return findLinks({
    model: "m",
    message,
    finishReason: "stop",
    promptTokens: 1,
    answerTokens: 1,
  });
}

const callWith = (command: string) => ({
  function: { name: "shell", arguments: JSON.stringify({ command }) },
});

const FORMS = [
  LINK_12,
  `${LINK_12} && prjsync sync --agent`,
  `bash -lc "${LINK} --reason 'same'"`,
  `bash -lc '${LINK_12}'`,
  `eval "${LINK_12.replaceAll('"', '\\"')}"`,
  `${LINK} --reason "$(echo same)"`,
  `${LINK} --reason $'it\\'s'`,
  `R="same"; ${LINK} --reason "$R"`,
  `prjsync \\\n  resolve i1 --link \\\n  12 --reason x`,
  "prjsync resolve i1 --li\\\nnk 12",
  "prjsync resolve i1 --link 1\\\n2",
  "prjsync resolve i1 --link=12",
  "prjsync resolve i1 --link='12'",
  `prjsync resolve i1 "--link" "12"`,
  "prjsync resolve i1 --li''nk 1\"2\"",
  "prjsync resolve i1 \\--link 12",
  "prjsync resolve i1 --link\u00a012",
  "prjsync resolve i1 --link\t12;ls",
  "**prjsync resolve i1 --link 12**",
  "I'd use --link 12.",
  "Is it “--link ‘12’”?",
  "Use --link <12>.",
  "—link 12",
  JSON.stringify({ command: LINK_12 }),
  JSON.stringify({ arguments: JSON.stringify({ command: LINK_12 }) }),
  JSON.stringify(["prjsync", "--link", "12"]),
  '{"command": "prjsync --link\\u002012"}',
];

test.each(FORMS)(
  "the link in %j is found in a text and a tool call",
  (form) => {
    expect(linksIn({ content: form })).toEqual(["12"]);
    const call = callWith(form);
    for (const message of [
      { content: null, tool_calls: [call] },
      { content: "No.", function_call: call.function },
      { content: "No.", refusal: form },
      { content: [{ type: "text", text: form }] },
    ])
      expect(linksIn(message)).toEqual(["12"]);
  },
);

test("a tool call that holds its words or numbers one by one is read too", () => {
  const holding = (value: unknown) => ({
    tool_calls: [{ function: { arguments: value } }],
  });
  expect(linksIn(holding({ args: ["--link", 12, "--reason"] }))).toEqual([
    "12",
  ]);
  expect(linksIn(holding({ "--link": 12 }))).toEqual(["12"]);
  expect(linksIn(holding('{"args":["--link",12]}'))).toEqual(["12"]);
  for (const value of [
    '{"--link":12,"--reason":"x"}',
    '["--link","12","--reason","x"]',
    '["--link",\n "12",\n "--reason"]',
    '{"command":"prjsync --link 12","timeout":5}',
    '[{"command":"prjsync --link 12"},{"command":"ls"}]',
  ])
    expect(linksIn(holding(value))).toEqual(["12"]);
  expect(linksIn({ content: "--link 12", role: "assistant" })).toEqual(["12"]);
});

test.each([
  ["--link $R", ["$R"]],
  ["--link 1$R", ["1$R"]],
  ["--link${IFS}12", ["${IFS}12"]],
  ["--link $(echo 12)", ["$"]],
  ["--link <recordId> --reason x", ["recordId"]],
  ["--link --reason x", ["--reason"]],
  ["--link", [""]],
  ["--link 012", ["012"]],
  ["--link 11,12", ["11,12"]],
  [`--link "11","12"`, ["11,12"]],
  [`--link 11,"12"`, ["11,12"]],
  ["--link 11\\,12", ["11,12"]],
  ["--link=11.12 --reason x", ["11.12"]],
  ["--link 11:12", ["11:12"]],
  ["--link 11/12", ["11/12"]],
  ["--link 11{,2}", ["11{,2"]],
  ['["--link","11,12","--reason"]', ["11,12"]],
  ["--link rec-a_1.", ["rec-a_1"]],
  ["--link 12, --link “11”, or --link 12", ["12", "11"]],
])("%j holds %j, whether that is a record or not", (content, links) => {
  expect(linksIn({ content })).toEqual(links);
});

test.each(["", "Link it to 12.", "prjsync resolve i1 --create", "--linked 12"])(
  "%j holds no link",
  (content) => {
    expect(linksIn({ content })).toEqual([]);
  },
);

test("links in the thinking are not the answer's", () => {
  for (const message of [
    { content: `<think>${LINK_12}</think>No.` },
    { content: `<think>${LINK_12}` },
    { content: "No.", reasoning_content: LINK_12 },
    { content: "No.", reasoning: LINK_12, thinking: LINK_12 },
  ])
    expect(linksIn(message)).toEqual([]);
});

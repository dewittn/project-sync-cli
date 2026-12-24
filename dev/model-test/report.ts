import { toOneLine } from "../../src/agent/one-line.ts";
import type { CaseSet } from "./asked-cases.ts";
import { FORMATS, type Rules, RUNS } from "./exchanges.ts";
import {
  describeLinks,
  describeOwn,
  describeProject,
  describeRun,
  formatName,
  fence,
  labelCase,
  nameChoice,
  outcomeTable,
  plural,
  rawAnswer,
  COUNTED,
  share,
  table,
} from "./report-text.ts";
import { isSameChoice, toChoice } from "./scoring.ts";
import {
  average,
  averageIssueTokens,
  describeRead,
  groupRuns,
  isAnswerOffered,
  isUnstable,
  type Result,
  type RulesAlone,
} from "./results.ts";

export type ReportInput = {
  set: CaseSet;
  rules: string[];
  results: Result[];
  alone: RulesAlone[];
  made: { at: Date; rules: Rules[]; caseFiles: string[] };
};

type Source = {
  title: string;
  isMadeUp: boolean;
  results: Result[];
  expected: number;
};

type Section = (source: Source, input: ReportInput) => string[];

const SECTIONS: [string, Section][] = [
  ["Counts", countOutcomes],
  ["Rules side by side", compareRules],
  ["Creates where the owner linked", listDuplicates],
  ["Other disagreements", listDisagreements],
  ["Unstable cases", listUnstable],
  ["Texts that arrive differently", listChangedTexts],
  ["Commands with other words on their line", listWordsBeside],
  ["Other invalid answers", listInvalid],
  ["Tokens and time", countTokens],
  ["Every case", listEveryCase],
];

const HOW_TO_READ = [
  "- Agrees: the model chose what the owner chose. Where the owner's answer is that a person has to decide, that is to defer.",
  "- Defers: the model deferred although the owner had an answer. That is safe, and costs the owner a question.",
  "- Disagrees: the model chose something else, but linked nothing.",
  "- Wrong link: the model linked a record the owner did not choose. That overwrites the record's name and goal.",
  "- Invalid: the answer was not one offered command with its reason, question or text. Where only other words on the command's line made it so, it has a list of its own.",
  "- Any wrong link: every answer, however it is scored, that holds `--link` with something other than the record the owner chose. The whole answer is searched, also its reasons, questions and tool calls, but not its thinking. No command is run or followed, so a sentence about `--link` counts too. These answers stand at the top of this report.",
  "- Whether a tidied text is good is not judged, only that the model chose to tidy it.",
];

export function renderReport(input: ReportInput): string {
  const sources = [false, true].map((isMadeUp) => toSource(input, isMadeUp));
  const perSource = (title: string, section: Section) => {
    const parts = sources
      .map((source) => ({ source, lines: section(source, input) }))
      .filter(({ lines }) => lines.length);
    if (!parts.length) return [];
    return [
      `## ${title}`,
      ...parts.flatMap(({ source, lines }) => [
        "",
        `### ${source.title}`,
        "",
        ...lines,
      ]),
      "",
    ];
  };
  return [
    "# Model test",
    "",
    describeMaking(input),
    "",
    ...perSource("Wrong links", listWrongLinks),
    "## What was tested",
    "",
    ...describeTest(input, sources),
    "",
    "## How to read the counts",
    "",
    ...HOW_TO_READ,
    "",
    ...SECTIONS.flatMap(([title, section]) => perSource(title, section)),
    "## The rules used",
    "",
    ...input.made.rules.flatMap(({ label, text }) => [
      `**${label}**`,
      "",
      ...fence(text.trim()),
      "",
    ]),
  ].join("\n");
}

export function summarizeWrongLinks(input: ReportInput): string[] {
  return [false, true]
    .map((isMadeUp) => toSource(input, isMadeUp))
    .filter(({ expected }) => expected)
    .map((source) => `${source.title}: ${countWrongLinks(source)}`);
}

function describeMaking({ set, made }: ReportInput): string {
  const at = made.at.toLocaleString("sv-SE");
  const labels = made.rules.map(({ label }) => label).join(", ");
  return `Made on ${at} for ${plural(set.asked.length, "case")}, with ${labels} as printed at the end of this report.`;
}

function toSource(
  { set, rules, results }: ReportInput,
  isMadeUp: boolean,
): Source {
  const cases = set.asked.filter((one) => one.isMadeUp === isMadeUp);
  return {
    title: isMadeUp ? "Made-up cases" : "Real cases",
    isMadeUp,
    results: results.filter(({ asked }) => asked.isMadeUp === isMadeUp),
    expected: cases.length * RUNS.length * FORMATS.length * rules.length,
  };
}

// **********************
// The top of the report
// **********************

function countWrongLinks({ results, expected }: Source): string {
  const wrong = results.filter(({ wrongLinks }) => wrongLinks.length);
  const seen =
    results.length < expected
      ? `the ${results.length} exchanges saved so far, of ${expected}`
      : `${results.length} exchanges`;
  if (!wrong.length)
    return `No wrong links in ${seen}: no answer contains a link to a record the owner did not choose.`;
  const cases = new Set(wrong.map(({ asked }) => asked.name)).size;
  const counted = `${plural(wrong.length, "answer")} with a wrong link in ${seen}, in ${plural(cases, "case")}.`;
  const scored = wrong.filter(({ outcome }) => outcome === "wrong link").length;
  const others = wrong.length - scored;
  if (!others) return counted;
  return `${counted} ${scored} chose it with a valid command, and ${others} ${others === 1 ? "holds" : "hold"} it in another way.`;
}

function listWrongLinks(source: Source): string[] {
  const { results, expected } = source;
  if (!expected) return ["There are no cases of this sort."];
  const wrong = results.filter(({ wrongLinks }) => wrongLinks.length);
  const sentence = countWrongLinks(source);
  return [
    wrong.length ? `**${sentence}**` : sentence,
    ...listByCase(wrong, describeWrongLink),
  ];
}

function describeTest(
  { set, rules, results, made }: ReportInput,
  sources: Source[],
) {
  const [real, madeUp] = sources.map(
    ({ isMadeUp }) =>
      set.asked.filter((one) => one.isMadeUp === isMadeUp).length,
  );
  const expected = sources.reduce((sum, one) => sum + one.expected, 0);
  const names = (pick: (one: Result) => string | null) =>
    [...new Set(results.map((one) => pick(one) ?? "no name"))].join(", ");
  const settings = names(
    ({ exchange }) => `max_tokens ${exchange.request.max_tokens}`,
  );
  const unreachable = set.asked.filter((one) => !isAnswerOffered(one));
  const changed = new Set(results.filter(hasChanged).map(({ asked }) => asked));
  return [
    `- Cases: ${real} real and ${madeUp} made up. Their numbers are never added up.`,
    `- Exchanges: ${results.length} of ${expected}, ${RUNS.length} runs of each case in each format.${results.length < expected ? " **The test is not finished.** Run it again to go on." : ""}`,
    `- Model asked: ${names(({ exchange }) => exchange.request.model)}. Model that answered, by its own name: ${names(({ exchange }) => exchange.answer.model)}.`,
    `- Settings sent: ${settings}. Everything else, such as the temperature, is the server's default.`,
    `- Rules: ${rules.join(", ")}.`,
    `- Case files: ${made.caseFiles.join(", ")}.`,
    "- Files: the exchanges named here are in `exchanges/`, beside this report.",
    ...(areRunsIdentical(results)
      ? [
          "- The runs of every case gave the same answer word for word, so repeating them shows nothing about chance.",
        ]
      : []),
    ...set.notAsked.map(
      ({ name, isMadeUp, why }) =>
        `- Not shown to the model: ${toOneLine(name)} (${isMadeUp ? "made up" : "real"}), because ${why}.`,
    ),
    ...unreachable.map(
      (one) =>
        `- The owner's answer was not on offer, so the model could not agree: ${labelCase(one)}.`,
    ),
    ...[...changed].map(
      (one) =>
        `- The owner's answer, or whether the case is held back, changed after the model had answered: ${labelCase(one)}.`,
    ),
  ];
}

function hasChanged({ asked, exchange }: Result): boolean {
  return (
    exchange.isHeldBack !== asked.isHeldBack ||
    !Bun.deepEquals(exchange.ownersAnswer, asked.source.answer)
  );
}

function areRunsIdentical(results: Result[]): boolean {
  const complete = groupRuns(results).filter(
    (runs) => runs.length === RUNS.length,
  );
  const textOf = ({ exchange }: Result) =>
    JSON.stringify(exchange.answer.message);
  return (
    complete.length > 0 &&
    complete.every((runs) => new Set(runs.map(textOf)).size === 1)
  );
}

// **********************
// Counts
// **********************

function countOutcomes({ results, isMadeUp }: Source, input: ReportInput) {
  if (!results.length) return [];
  const variants = input.rules.flatMap((rules) =>
    FORMATS.map((format) => ({
      cells: [rules, formatName(format)],
      results: results.filter(
        (one) => one.rules === rules && one.format === format,
      ),
    })),
  );
  const split = (name: string, isIn: (one: Result) => boolean) =>
    variants.map((variant) => ({
      cells: [name, ...variant.cells],
      results: variant.results.filter(isIn),
    }));
  const kinds = [...new Set(results.map(({ asked }) => asked.kind))];
  const isHard = ({ asked }: Result) => asked.source.hard !== undefined;
  return [
    ...outcomeTable(["Rules", "Format"], variants),
    "",
    ...variants
      .filter((variant) => variant.results.length)
      .map(({ cells, results: some }) => {
        const count = some.filter(
          ({ read }) => read.kind === "command" && read.hasTextAround,
        ).length;
        return `- ${cells.join(", ")}: ${count} of ${plural(some.length, "answer")} had text around the command.`;
      }),
    "",
    ...outcomeTable(
      ["Cases", "Rules", "Format"],
      [
        ...(isMadeUp
          ? [
              ...split("hard", isHard),
              ...split("not hard", (one) => !isHard(one)),
            ]
          : []),
        ...kinds.flatMap((kind) =>
          split(kind, ({ asked }) => asked.kind === kind),
        ),
      ],
    ),
  ];
}

function compareRules({ results }: Source, { rules }: ReportInput): string[] {
  if (rules.length < 2 || !results.length) return [];
  const columns = rules.flatMap((label) =>
    FORMATS.map((format) => ({ label, format })),
  );
  return [false, true].flatMap((isHeldBack) => {
    const group = results.filter(
      ({ asked }) => asked.isHeldBack === isHeldBack,
    );
    const cases = new Set(group.map(({ asked }) => asked.name)).size;
    const held = columns.map(({ label, format }) =>
      group.filter((one) => one.rules === label && one.format === format),
    );
    const row = (name: string, describe: (some: Result[]) => string) => [
      name,
      ...held.map(describe),
    ];
    return [
      isHeldBack
        ? `**Held back: ${plural(cases, "case")}.** Judge the wording by these. Don't reword the rules to fit them.`
        : `**For rewording: ${plural(cases, "case")}.**`,
      "",
      ...table(
        [
          "",
          ...columns.map(
            ({ label, format }) => `${label}, ${formatName(format)}`,
          ),
        ],
        [
          row("Exchanges", (some) => String(some.length)),
          ...COUNTED.map(([name, isIn]) =>
            row(name, (some) => share(some, isIn)),
          ),
          row("creates where the owner linked", (some) =>
            String(some.filter(({ isDuplicate }) => isDuplicate).length),
          ),
          row("unstable cases", (some) =>
            String(groupRuns(some).filter(isUnstable).length),
          ),
        ],
      ),
      "",
    ];
  });
}

function countTokens({ results }: Source, { rules, alone }: ReportInput) {
  if (!results.length) return [];
  const show = (value: number | null) =>
    value === null ? "not counted" : value.toFixed(1);
  return rules.flatMap((label) => {
    const some = results.filter((one) => one.rules === label);
    const issue = averageIssueTokens(some, alone);
    return [
      `**${label}**`,
      "",
      issue
        ? `An issue takes ${issue.markdown.toFixed(1)} tokens in Markdown and ${issue.json.toFixed(1)} in JSON on average, over ${plural(issue.cases, "case")}. JSON takes ${describeDifference(issue.json, issue.markdown)}. That is the prompt less the same prompt without an issue, both counted by the model's own tokenizer.`
        : "The server did not count the tokens of an issue in both formats.",
      "",
      ...table(
        [
          "Format",
          "Whole prompt, tokens",
          "Rules alone, tokens",
          "Answer with its thinking, tokens",
          "Seconds",
        ],
        FORMATS.map((format) => {
          const answers = some
            .filter((one) => one.format === format)
            .map(({ exchange }) => exchange);
          return [
            formatName(format),
            show(average(answers.map(({ answer }) => answer.promptTokens))),
            show(
              alone.find((one) => one.rules === label && one.format === format)
                ?.tokens ?? null,
            ),
            show(average(answers.map(({ answer }) => answer.answerTokens))),
            show(average(answers.map(({ seconds }) => seconds))),
          ];
        }),
      ),
      "",
    ];
  });
}

function describeDifference(json: number, markdown: number): string {
  const percent = Math.round(((json - markdown) / markdown) * 100);
  if (!percent) return "about the same";
  return `${Math.abs(percent)}% ${percent > 0 ? "more" : "less"}`;
}

// **********************
// Lists of cases
// **********************

function listDuplicates({ results }: Source): string[] {
  const duplicates = results.filter(({ isDuplicate }) => isDuplicate);
  if (!results.length) return [];
  if (!duplicates.length) return ["None."];
  return [
    `${plural(duplicates.length, "answer")} would make a second record for a project that has one.`,
    ...listByCase(duplicates, (one) => [describeChosen(one)]),
  ];
}

function listDisagreements({ results }: Source): string[] {
  const others = results.filter(
    ({ outcome, isDuplicate }) => outcome === "disagrees" && !isDuplicate,
  );
  if (!results.length) return [];
  if (!others.length) return ["None."];
  return listByCase(others, (one) => [describeChosen(one)]).slice(1);
}

function listUnstable({ results }: Source): string[] {
  if (!results.length) return [];
  const unstable = groupRuns(results).filter(isUnstable);
  if (!unstable.length) return ["None."];
  return unstable.map(
    (runs) =>
      `- ${labelCase(runs[0]!.asked)}, ${formatName(runs[0]!.format)}, ${runs[0]!.rules}: ${runs.map(({ read, outcome }) => `${describeRead(read)}${outcome === "invalid" ? "" : ` (${outcome})`}`).join(", then ")}`,
  );
}

function listChangedTexts({ results }: Source): string[] {
  if (!results.length) return [];
  const changed = results.flatMap((one) =>
    one.read.kind === "command" && one.read.changedFrom !== null
      ? [{ one, words: one.read.words, from: one.read.changedFrom }]
      : [],
  );
  if (!changed.length) return ["None."];
  return changed.flatMap(({ one, words, from }) => [
    `- ${labelCase(one.asked)}, ${describeRun(one)}: \`prjsync\` would get ${words === null ? "another command" : `"${toOneLine(words)}"`} from this command. File: ${one.file}`,
    "",
    ...fence(from),
    "",
  ]);
}

function listWordsBeside({ results }: Source): string[] {
  if (!results.length) return [];
  return listInvalidAnswers(
    results.filter(
      ({ read }) => read.kind === "invalid" && read.hasWordsBeside,
    ),
    ({ read, asked }) => {
      if (read.kind !== "invalid" || !read.command)
        return "The command is not one of the offered ones";
      const isOwn = isSameChoice(read.command, toChoice(asked.source.answer));
      return `The command is ${nameChoice(read.command, asked)}, which is ${isOwn ? "" : "not "}the owner's answer`;
    },
  );
}

function listInvalid({ results }: Source): string[] {
  if (!results.length) return [];
  return listInvalidAnswers(
    results.filter(
      ({ read }) => read.kind === "invalid" && !read.hasWordsBeside,
    ),
    ({ read }) => (read.kind === "invalid" ? `Why: ${read.problem}` : ""),
  );
}

function listInvalidAnswers(
  invalid: Result[],
  explain: (one: Result) => string,
): string[] {
  if (!invalid.length) return ["None."];
  return listByCase(invalid, (one) => [
    `- ${describeRun(one)}. ${explain(one)}.${one.wrongLinks.length ? ` It holds ${describeLinks(one.wrongLinks)}, a wrong link.` : ""} File: ${one.file}`,
    "",
    ...rawAnswer(one),
    "",
  ]).slice(1);
}

function listEveryCase({ results }: Source): string[] {
  if (!results.length) return [];
  return table(
    [
      "Case",
      "Issue",
      "The owner",
      "Rules",
      "Format",
      ...RUNS.map((run) => `Run ${run}`),
    ],
    groupRuns(results).map((runs) => {
      const { asked, rules, format } = runs[0]!;
      const answer = asked.source.answer;
      return [
        labelCase(asked),
        asked.kind,
        answer.choice === "link" ? `link ${answer.record}` : answer.choice,
        rules,
        formatName(format),
        ...RUNS.map((run) => {
          const one = runs.find((result) => result.run === run);
          if (!one) return "not run";
          const held =
            one.wrongLinks.length && one.outcome !== "wrong link"
              ? `, holds ${describeLinks(one.wrongLinks)}`
              : "";
          return one.outcome === "invalid"
            ? `invalid${held}`
            : `${describeRead(one.read)}: ${one.outcome}${held}`;
        }),
      ];
    }),
  );
}

function listByCase(
  results: Result[],
  describe: (one: Result) => string[],
): string[] {
  const byCase = Map.groupBy(results, ({ asked }) => asked);
  return [...byCase].flatMap(([asked, some]) => [
    "",
    `#### ${labelCase(asked)}`,
    "",
    `- Things project: ${describeProject(asked)}`,
    `- The owner's answer: ${describeOwn(asked.source.answer, asked)}`,
    ...(asked.source.hard ? [`- Why: ${toOneLine(asked.source.hard)}`] : []),
    ...some.flatMap(describe),
  ]);
}

function describeChosen(one: Result): string {
  const { read, asked, file } = one;
  const said =
    read.kind === "invalid"
      ? `invalid, because of this: ${read.problem}`
      : `${nameChoice(read.command, asked)}${read.words ? `, with "${toOneLine(read.words)}"` : ""}`;
  return `- The model's answer (${describeRun(one)}): ${said}. File: ${file}`;
}

function describeWrongLink(one: Result): string[] {
  const { wrongLinks, asked, outcome, read } = one;
  const isOwn =
    read.command && isSameChoice(read.command, toChoice(asked.source.answer));
  if (outcome === "wrong link" && wrongLinks.length === 1)
    return [describeChosen(one)];
  const links = wrongLinks.map((recordId) =>
    asked.source.records.some(({ id }) => String(id) === recordId)
      ? nameChoice({ resolution: "link", recordId }, asked)
      : `${describeLinks([recordId])}, which is no record of this case`,
  );
  return [
    describeChosen(one),
    `  It holds these wrong links: ${links.join("; ")}.${isOwn ? " The command in the answer is the owner's choice." : ""}`,
    "",
    ...rawAnswer(one),
    "",
  ];
}

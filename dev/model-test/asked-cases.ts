import type { Issue } from "../../src/planning/plan.ts";
import { readBackground } from "../../src/agent/background.ts";
import { makePlan } from "../../src/planning/make-plan.ts";
import { type IssueView, viewIssue } from "../../src/agent/issue-view.ts";
import {
  offerCommands,
  type OfferedCommand,
} from "../../src/agent/offered-commands.ts";
import { DEFAULT_SIMILARITY_THRESHOLD } from "../../src/settings/settings.ts";
import { Failure } from "../../src/failure.ts";
import {
  describePlan,
  issuesAbout,
  type MatchingCase,
  readCase,
} from "../cases/cases.ts";

export type AskedCase = {
  name: string;
  source: MatchingCase;
  isMadeUp: boolean;
  isHeldBack: boolean;
  kind: Issue["kind"];
  view: IssueView;
  offered: OfferedCommand[];
};

export type CaseNotAsked = { name: string; isMadeUp: boolean; why: string };

export type CaseSet = { asked: AskedCase[]; notAsked: CaseNotAsked[] };

const ISSUE_ID = "i1";
const HELD_BACK_EVERY = 3;

export function prepareCases(cases: MatchingCase[]): CaseSet {
  checkNames(cases);
  const parts = [false, true].map((isMadeUp) =>
    prepareSource(
      cases.filter(({ madeUp = false }) => madeUp === isMadeUp),
      isMadeUp,
    ),
  );
  return {
    asked: parts.flatMap(({ asked }) => asked),
    notAsked: parts.flatMap(({ notAsked }) => notAsked),
  };
}

function prepareSource(cases: MatchingCase[], isMadeUp: boolean): CaseSet {
  const set: CaseSet = { asked: [], notAsked: [] };
  for (const source of cases) {
    const { name } = source;
    const input = readCase(source, DEFAULT_SIMILARITY_THRESHOLD);
    const plan = makePlan(input);
    const [issue, ...more] = issuesAbout(source, plan);
    if (!issue || more.length) {
      const why = issue
        ? `it raises ${more.length + 1} issues, and a case shows one`
        : `it raises no issue of its own; the plan says "${describePlan(source, plan)}"`;
      set.notAsked.push({ name, isMadeUp, why });
      continue;
    }
    set.asked.push({
      name,
      source,
      isMadeUp,
      isHeldBack: set.asked.length % HELD_BACK_EVERY === 0,
      kind: issue.kind,
      view: viewIssue(
        issue,
        { id: ISSUE_ID, position: 1, total: 1 },
        readBackground(input),
      ),
      offered: offerCommands(ISSUE_ID, issue),
    });
  }
  return set;
}

function checkNames(cases: MatchingCase[]): void {
  const seen = new Set<string>();
  for (const { name } of cases) {
    if (seen.has(name))
      throw new Failure(`Two cases are called "${name}". Rename one of them.`);
    seen.add(name);
  }
}

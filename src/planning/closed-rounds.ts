import type { Matcher } from "./matching.ts";
import type { Decided } from "./decisions.ts";
import { raiseUnsureMatch } from "./decisions.ts";
import { toGoneEntry } from "./closed-projects.ts";
import type { GoneProjectEntry, Issue, ProjectDecision } from "./plan.ts";
import { decideRound, type RoundTools } from "./round-changes.ts";
import { isClosedRound } from "./rounds.ts";
import { isClosedStatus } from "./status.ts";
import type { ClosedProject } from "../things/projects.ts";

type Outcome = {
  decisions: ProjectDecision[];
  issues: Issue[];
  goneProjects: GoneProjectEntry[];
};

export function planClosedRounds(matcher: Matcher, tools: RoundTools): Outcome {
  const outcome: Outcome = { decisions: [], issues: [], goneProjects: [] };
  for (const project of tools.rounds.currents.filter(isClosedRound)) {
    const match = matcher.matchClosedRound(project);
    if (!match) continue;
    if (match.decision === "issue") {
      outcome.issues.push(raiseUnsureMatch(project, match));
      continue;
    }
    const { record } = match;
    const { decision, issues }: Decided = decideRound(
      project,
      match.decision,
      record,
      tools,
    );
    if (decision.recordChanges.length) outcome.decisions.push(decision);
    outcome.issues.push(...issues);
    if (isCanceledButActive(project, decision))
      outcome.goneProjects.push(
        toGoneEntry(project.id, project.title, "canceled", record.ref),
      );
  }
  return outcome;
}

function isCanceledButActive(
  { state }: ClosedProject,
  { round, record }: ProjectDecision,
): boolean {
  const status = round ? round.status : record!.status;
  return state === "canceled" && !isClosedStatus(status);
}

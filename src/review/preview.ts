import { isSameText } from "../planning/texts.ts";
import type { RecordId } from "../planning/plan.ts";
import type { Answer, Step } from "./answers.ts";
import { losesLines } from "./line-diff.ts";
import type { Item, LinkCheck, Review } from "./review.ts";
import type { Side, Sides } from "./sides.ts";
import { sayAbout, sayConfirm } from "./wording.ts";

export type MergedTexts = {
  note: string;
  goal: string;
  keepsNote: boolean;
  keepsGoal: boolean;
  typed: string | null;
};

export type Preview = {
  sides: Sides;
  merged: MergedTexts | null;
  says: string[];
  confirm: string | null;
  loses: "text" | "value" | null;
  isRefused: boolean;
};

type Link = Answer & { kind: "link" | "link project" };
type Possible = Extract<LinkCheck, { kind: "possible" }>;

const WRITES_NOTHING: Step["kind"][] = ["keep", "ignore", "none of them"];
const BETWEEN = "\n\n";

export async function previewOf(
  review: Review,
  item: Item,
  step: Step,
  decisionsFile: string,
): Promise<{ preview: Preview; answer: Answer | null }> {
  const { issue } = item.queued;
  const answer = isAnswer(step) ? step : null;
  const check =
    answer !== null && !WRITES_NOTHING.includes(step.kind)
      ? await review.check(item, answer)
      : null;
  const effects = check?.kind === "possible" ? check : null;
  const isLink = step.kind === "link" || step.kind === "link project";
  const sides = review.sides({
    projectId:
      step.kind === "link project"
        ? step.project.id
        : (issue.project?.id ?? null),
    recordId: recordFor(item, step),
    changes: effects?.changes ?? [],
  });
  const preview: Preview = {
    sides,
    merged: mergedFor(item, step),
    says: sayAbout(item, step, check, decisionsFile),
    confirm: confirmFor(step, effects),
    loses: effects && lossIn(sides),
    isRefused: isLink && effects === null,
  };
  const listed = effects ? { listed: effects.changes } : {};
  return { preview, answer: answer && { ...answer, ...listed } };
}

function recordFor({ queued }: Item, step: Step): RecordId | null {
  if (step.kind === "link") return step.candidate.record.id;
  if (step.kind === "create") return null;
  return queued.issue.record?.id ?? null;
}

function confirmFor(step: Step, effects: Possible | null): string | null {
  if (step.kind === "ignore") return sayConfirm("ignore", step.kind);
  if (!isLinkStep(step) || !effects) return null;
  const { clears, passedOver, stopsIgnoring } = effects;
  const isMore =
    clears.length > 0 ||
    passedOver.length > 0 ||
    stopsIgnoring ||
    (step.kind === "link" && step.candidate.holder !== null);
  return isMore ? sayConfirm("more", step.kind) : null;
}

function lossIn({ things, nocodb }: Sides): Preview["loses"] {
  if ([things, nocodb].some((side) => side && losesValue(side, ["text"])))
    return "text";
  const isLost =
    (nocodb && losesValue(nocodb, ["title", "area", "status"])) ||
    (things && losesValue(things, ["title", "area", "status"]));
  return isLost ? "value" : null;
}

function isAnswer(step: Step): step is Answer {
  return !["skip", "search", "type a text"].includes(step.kind);
}

function isLinkStep(step: Step): step is Link {
  return step.kind === "link" || step.kind === "link project";
}

function losesValue(side: Side, parts: (keyof Side)[]): boolean {
  return parts.some((part) => {
    const { now, then } = side[part];
    if (then === null || !now.trim()) return false;
    return part === "text" ? losesLines(now, then) : !isSameText(now, then);
  });
}

function mergedFor({ queued }: Item, step: Step): MergedTexts | null {
  const { issue } = queued;
  if (issue.kind !== "notes_merged") return null;
  const { note, goal, merged } = issue;
  if (!isSameText(note.trim() + BETWEEN + goal.trim(), merged)) return null;
  const from = step.kind === "text" ? step.from : null;
  return {
    note,
    goal,
    keepsNote: from === null || from === "note",
    keepsGoal: from === null || from === "goal",
    typed: from === "owner" && step.kind === "text" ? step.text : null,
  };
}

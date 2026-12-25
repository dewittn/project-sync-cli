import { basename } from "node:path";
import {
  describeEarlier,
  describeEffects,
  describeOutcome,
} from "../agent/describe-choice.ts";
import type { Choice } from "../prompts/terminal.ts";
import { shorten, widthOf } from "../prompts/text-width.ts";
import { firstLine, splitLines, toOneLine } from "../agent/one-line.ts";
import type {
  Candidate,
  GoneProjectEntry,
  Holder,
  Issue,
  PlanReport,
  RecordRef,
} from "../planning/plan.ts";
import { withoutRequest } from "../nocodb/request-error.ts";
import { isClosedStatus } from "../planning/status.ts";
import { isSameText } from "../planning/texts.ts";
import type { Change, FinishedChoice, SyncIssue } from "../sync/result.ts";
import type { Answer, Step } from "./answers.ts";
import type {
  Changed,
  Effects,
  HeldBy,
  Item,
  LinkCheck,
  Outcome,
} from "./review.ts";
import type { Search } from "./search.ts";
import type { Part, Sides, ThingsSide } from "./sides.ts";

const SLOW =
  "When Things or NocoDB doesn't answer, this can take half a minute or longer.";
const SIDES = { note: "note in Things", goal: "Goal in NocoDB" };
export const WORDS = {
  loading: "Reading Things and NocoDB...",
  saving: "Saving your answer...",
  nothingOpen: "Nothing is waiting for you.",
  howToChoose: "Number or arrows, then Return. q stops and keeps your answers.",
  notOnTheList: "is not on the list",
  stopsAfterReading: `The review stops when both are read. An answer from before that is not finished yet is finished first. ${SLOW}`,
  finishing: `Finishing this answer first, then the review stops. ${SLOW}`,
  secret: "That holds a part of the NocoDB token, so it is not used.",
  hidden: "The next text holds a part of the NocoDB token, so it is not shown.",
  noWords: "That has no words in it, so it is not used.",
  busy: "A sync is running at the moment, so your answer was not used. Wait until it is finished, then choose again.",
  tooSoon: "Let go of Return for a moment, then press it once.",
  tryAgain: "Reading both sides again...",
  inTheLog: "The request is in prjsync.log.",
  listNotRead:
    "The sync is finished, but what is waiting for you could not be read again, so the number may be out of date.",
  reviewNow: "Do you want to go through them now?",
  runReview: "Run `prjsync review` to go through them.",
  movedCard:
    "If you moved the card yourself, set the Status here and move the card back afterwards. It stays there then.",
  noTerminal:
    "The review asks questions, so it needs a terminal. Without one, use `prjsync report` to see what is open and `prjsync resolve` to settle it.",
  forPeople:
    "The review is for a person. Use `prjsync sync --agent` and then `prjsync resolve`. Nothing was changed.",
} as const;

export const NOW_OR_LATER: Choice[] = [
  { label: "Yes, go through them now" },
  { label: "No, later" },
];
const MAX_LINES = 40;
const LINE_WIDTH = 80;
const MIN_TITLE_WIDTH = 24;
const STATES: Record<Holder["state"], string> = {
  open: "which is open in Things",
  repeating: "which repeats in Things",
  completed: "which is completed in Things",
  canceled: "which is canceled in Things",
  trashed: "which is in the Trash in Things",
  missing: "which is no longer in Things",
};

export function describeRefusal(
  check: Exclude<LinkCheck, { kind: "possible" }>,
  record: RecordRef,
): string {
  const about = `${capitalize(nameRecord(record))} can't be linked`;
  if (check.kind === "not possible") return `${about}: ${check.why}.`;
  if (!check.by)
    return `${about} yet. It is not clear which project a sync made for it. Answer that question first.`;
  return check.by.isOnlyPlanned
    ? `${about}: the next sync links it to ${nameHolder(check.by)}, because the names are the same. If that is wrong, rename that project in Things, then start the review again.`
    : `${about}: it belongs to ${nameHolder(check.by)}, ${STATES[check.by.state]}. If that project is only a double, move it to the Trash in Things, then start the review again.`;
}

function describeIgnoreList(
  record: RecordRef,
  { clears, passedOver, stopsIgnoring, alreadyIgnored }: Effects,
): string[] {
  const isAlready = ({ id }: RecordRef) =>
    alreadyIgnored.some((one) => one.id === id);
  return [
    ...clears.map(
      (one) =>
        `${capitalize(nameRecord(one))} loses the UUID of this project${isAlready(one) ? ". It is already on the ignore list" : " and goes on the ignore list"}, so no project is made for it.`,
    ),
    ...passedOver.map(
      (one) =>
        `${capitalize(nameRecord(one))} has the same name. It ${isAlready(one) ? "is already" : "goes"} on the ignore list, so no project is made for it.`,
    ),
    ...(stopsIgnoring
      ? [
          `${capitalize(nameRecord(record))} is on the ignore list. Its line is taken out of the decisions file.`,
        ]
      : []),
  ];
}

const NOT_USED = {
  changed:
    "This has changed since it was shown, so your answer was not used. This is how it is now.",
  gone: "This was settled in the meantime, or what it was about has changed. Your answer was not used.",
  "not corrected": "It is not corrected yet, so your answer changed nothing.",
};

function describeAnswer(outcome: Outcome): string {
  if (outcome.kind !== "settled") return NOT_USED[outcome.kind];
  const { choice, changed, isStillOpen } = outcome;
  const { why } = choice.end;
  const isRequestHidden = why !== null && withoutRequest(why) !== why;
  const stays =
    choice.end.outcome === "failed"
      ? "It stays open, and the next review shows it again."
      : "It is still open.";
  return [
    describeOutcome(choice, "person"),
    ...describeEffects(choice, "person"),
    ...(isRequestHidden ? [WORDS.inTheLog] : []),
    ...describeChanged(changed),
    ...(isStillOpen ? [stays] : []),
  ].join("\n");
}

export function describeProblem(message: string): string {
  const text = withoutRequest(message);
  return text === message ? text : `${text} ${WORDS.inTheLog}`;
}

export function describeFinished(
  choice: FinishedChoice,
  changed: Changed,
): string {
  const said = [
    describeEarlier(choice, "person"),
    ...describeEffects(choice, "person"),
  ].join(" ");
  return [said, ...describeChanged(changed)].join("\n");
}

function describeChanged({ sure, unsure }: Changed): string[] {
  return [
    ...(sure.length ? [`This was changed:\n${describeChanges(sure)}`] : []),
    ...(unsure.length
      ? [`This may have been changed:\n${describeChanges(unsure)}`]
      : []),
  ];
}

export function describeEndByFailure(reason: string | null): string {
  return reason === null
    ? "Reading again went wrong too, so the review stops here."
    : `Reading again went wrong, so the review stops here. ${describeProblem(reason)}`;
}

export function sayUnseen(item: Item, outcome: Outcome): string | null {
  if (outcome.kind !== "settled") return null;
  const said = [
    ...describeEffects(outcome.choice, "person"),
    ...describeChanged(outcome.changed),
  ];
  const { sure, unsure } = outcome.changed;
  const isSeen =
    !sure.length && !unsure.length && !outcome.choice.end.alsoChanged.length;
  if (isSeen) return null;
  return [`${sayTitle(item.queued.issue)}:`, ...said].join("\n");
}

function countSaved(answered: number): string {
  return answered === 1 ? "1 answer is saved" : `${answered} answers are saved`;
}

export function describeEnd(
  answered: number,
  open: number,
  isStopped: boolean,
): string {
  const start = answered
    ? `${isStopped ? "Stopped. " : ""}${countSaved(answered)}.`
    : isStopped
      ? "Stopped."
      : "";
  const left =
    open === 0
      ? WORDS.nothingOpen
      : `${open === 1 ? "1 question is" : `${open} questions are`} still open. Run \`prjsync review\` to go on.`;
  return [start, left].filter(Boolean).join(" ");
}

const GONE: Record<GoneProjectEntry["state"], string> = {
  canceled: "canceled in Things",
  trashed: "in the Trash in Things",
  missing: "no longer in Things",
  repeating: "repeats in Things",
};

export function describeAttention({
  closedRecords,
  goneProjects,
  differentTexts,
}: PlanReport): string[] {
  const lines = [
    ...closedRecords.map(({ project, record }) =>
      toAttention(
        project.title,
        `still open in Things, record ${record.id} is ${record.status}`,
      ),
    ),
    ...goneProjects
      .filter(({ state }) => state !== "repeating")
      .map(({ projectTitle, state, record }) =>
        toAttention(
          projectTitle ?? record.title,
          `${GONE[state]}, record ${record.id} is ${record.status ? "still " + record.status : "still active"}`,
        ),
      ),
    ...differentTexts.map(({ project, record }) =>
      toAttention(
        project.title,
        `the note and the Goal of record ${record.id} differ`,
      ),
    ),
  ];
  return lines.length ? [`Needs a look: ${lines.length}`, ...lines] : [];
}

function toAttention(title: string, reason: string): string {
  const said = toOneLine(reason);
  const room = Math.max(LINE_WIDTH - widthOf(said) - 4, MIN_TITLE_WIDTH);
  return shorten(`  ${shorten(toOneLine(title), room)}: ${said}`, LINE_WIDTH);
}

export function describeWaiting(open: number, deferred: number): string[] {
  if (open + deferred === 0) return [WORDS.nothingOpen];
  return [
    `Waiting for you: ${open}`,
    ...(deferred ? [`Left for you earlier: ${deferred}`] : []),
  ];
}

function describeChanges(changes: Change[]): string {
  return changes.flatMap(describeChange).join("\n");
}

function describeChange({
  side,
  action,
  recordId,
  old,
  new: next,
}: Change): string[] {
  const place =
    side === "things"
      ? "Things"
      : action === "create"
        ? "NocoDB, a new record"
        : `NocoDB, record ${recordId}`;
  return Object.entries(next).flatMap(([field, value]) => {
    const name = `  ${place}, ${NAMES_IN_THINGS[field] ?? toOneLine(field)}`;
    const [before, after] = [asText(old[field]), asText(value)];
    if (!before) return showValue(name, after);
    return [
      name,
      ...showValue("    before", before),
      ...(after ? showValue("    now", after) : ["    now: (empty)"]),
    ];
  });
}

const NAMES_IN_THINGS: Record<string, string> = {
  notes: "the note",
  tags: "the tags",
};

function showValue(label: string, text: string): string[] {
  const lines = splitLines(text);
  return lines.length === 1
    ? [`${label}: ${quote(text)}`]
    : [`${label}:`, quoteLines(text)];
}

function asText(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  return typeof value === "string" ? value.trim() : "";
}

function proposalOf(issue: SyncIssue): string {
  return issue.kind === "project_completed" ? (issue.proposal?.to ?? "") : "";
}

function sayHolder(by: HeldBy): string {
  return `${by.isOnlyPlanned ? "the next sync links it to" : "belongs to"} ${nameHolder(by)}`;
}

function nameHolder({ title }: HeldBy): string {
  return title === null ? "another project" : quote(title);
}

function nameRecord({ id, title }: RecordRef): string {
  return `record ${id} ${quote(title)}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function quote(text: string): string {
  return `“${toOneLine(text)}”`;
}

function quoteLines(text: string): string {
  const lines = splitLines(text);
  const more = lines.length - MAX_LINES;
  return [
    ...lines
      .slice(0, MAX_LINES)
      .map((line) => `      | ${/^\s*/.exec(line)![0]}${toOneLine(line)}`),
    ...(more > 0 ? [`      (and ${more} more lines)`] : []),
  ].join("\n");
}

export type Group = "asked" | SyncIssue["kind"];
export type Label = { text: string; name?: string; tail?: string };

export const BOARD = {
  title: "Review",
  trial: "Trial: nothing in Things is changed",
  hidden: "(hidden: it holds a part of the NocoDB token)",
  things: "THINGS",
  nocodb: "NOCODB",
  noteBefore: "the note before",
  goalBefore: "the Goal before",
  newRecord: "a new record",
  noRecord: "no record",
  noProject: "no project",
  empty: "empty",
  newText: "New text",
  search: "Record",
  lookingFor: "any part of the name",
  noneFound: "No record has that in its name.",
  yes: "Yes",
  no: "No, go back",
  settled: "settled by another answer",
  later: "left for now",
  listKeys: "↑↓ move   Return open   q end",
  menuKeys: "↑↓ move   Return choose   Esc back   q end",
  searchKeys: "type to filter   ↑↓ move   Return choose   Esc back",
  typeKeys: "Return use it   Esc back",
  textKeys: "↑↓ scroll   Esc back",
  space: "Space whole text",
  tab: "Tab whole text",
} as const;

export const GROUPS: Record<Group, string> = {
  asked: "Questions left for you",
  unclear_creation: "Which project was made?",
  unmatched_project: "No record yet",
  ambiguous_match: "More than one fits",
  uuid_conflict: "The record belongs to another project",
  project_completed: "Completed in Things",
  invalid_value: "To correct first",
  write_failed: "Went wrong",
  notes_merged: "Two texts put together",
};

export const PART_NAMES: Record<Part, string> = {
  title: "Title",
  area: "Area",
  status: "Status",
  text: "Note/Goal",
};

export function sayTitle({ project, record }: SyncIssue): string {
  return project
    ? toOneLine(project.title) || "(no title)"
    : toOneLine(record?.title ?? "") || "(no name)";
}

export function sayCount(open: number, done: number): string {
  return done ? `${open} open, ${done} done` : `${open} open`;
}

export function sayMore(count: number, where: "above" | "below"): string {
  return `${where === "above" ? "↑" : "↓"} ${count} more`;
}

export function sayMoreLines(count: number): string {
  return `${count} more ${count === 1 ? "line" : "lines"}`;
}

export function sayEmptyLines(count: number): string {
  return count === 1 ? "(empty line)" : `(${count} empty lines)`;
}

export function saySameLines(count: number): string {
  return `… ${count} ${count === 1 ? "line stays" : "lines stay"}`;
}

export function sayDetail(
  issue: SyncIssue,
  question: string | null,
  waitsFor: RecordRef | null,
): string {
  if (waitsFor) return `waits for ${quote(waitsFor.title)}`;
  if (question) return toOneLine(question);
  const { candidates, record } = issue;
  const [first] = candidates;
  switch (issue.kind) {
    case "unmatched_project":
      return candidates.length === 1
        ? `similar to ${quote(first!.record.title)}`
        : `${candidates.length} similar records`;
    case "ambiguous_match":
      return issue.otherProjects.length
        ? `also ${issue.otherProjects.map(({ title }) => quote(title)).join(", ")}`
        : `${candidates.length} records`;
    case "uuid_conflict":
      return first ? `record ${first.record.id}` : "";
    case "project_completed":
      return `the record is still ${quote(record?.status ?? "")}`;
    case "invalid_value":
      return issue.property === "title"
        ? "no title"
        : `${issue.property} ${quote(issue.value)}`;
    case "write_failed":
      return record ? `record ${record.id}` : "";
    case "unclear_creation":
      return `${issue.projects.length === 1 ? "1 project" : `${issue.projects.length} projects`} may be the one`;
    case "notes_merged":
      return firstLine(issue.merged);
  }
}

export function sayMatter({ queued, waitsFor, ...item }: Item): string {
  const { issue } = queued;
  if (waitsFor)
    return `First answer which project was made for ${quote(waitsFor.title)}.`;
  switch (issue.kind) {
    case "unmatched_project":
      return issue.candidates.length === 1
        ? `It has no record. One has a similar name.${sayLater(issue)}`
        : `It has no record. ${issue.candidates.length} have similar names.${sayLater(issue)}`;
    case "ambiguous_match":
      return `${toOneLine(issue.why)}${sayLater(issue)}`;
    case "uuid_conflict":
      return `The record with its name belongs to another project.${sayLater(issue)}`;
    case "project_completed":
      if (issue.round && issue.proposal)
        return `${toOneLine(issue.why)} ${WORDS.movedCard}`;
      return issue.proposal
        ? "It is completed in Things, and its record is still active."
        : toOneLine(issue.why);
    case "invalid_value":
      if (issue.property === "status")
        return `A new round has begun, and NocoDB has no Status ${quote(issue.value)}. Add it to the field there, then check again.`;
      return issue.property === "title"
        ? "It has no title. Give it one in Things, then check again."
        : `NocoDB has no area ${quote(issue.value)}. Add it to the field there, then check again.`;
    case "write_failed":
      return withoutRequest(toOneLine(issue.why));
    case "unclear_creation":
      return "Things was asked to make a project for this record and gave no clear answer. Is it one of these?";
    case "notes_merged":
      return sayMerge(issue, item);
  }
}

function sayLater({ isRound }: Issue): string {
  return isRound
    ? " It repeats, so your answer also holds for its later rounds."
    : "";
}

function sayMerge(
  { allowed }: SyncIssue,
  { notMerged, isTrial }: Pick<Item, "notMerged" | "isTrial">,
): string {
  const start = "The note and the Goal differed, so prjsync joined them.";
  if (!(allowed as string[]).includes("text"))
    return `${start} One was edited since, so here you can only accept it.`;
  if (isTrial) return `${start} In the trial, only the Goal holds the result.`;
  const [left] = notMerged;
  return left
    ? `${start} The ${SIDES[left.side]} follows with the next sync.`
    : start;
}

export function sayQuestion({ question }: Item): string | null {
  if (!question) return null;
  return `${question.isFromAgent ? "The agent asks" : "You wrote"}: ${toOneLine(question.text)}`;
}

export function labelStep({ queued }: Item, step: Step): Label {
  switch (step.kind) {
    case "link":
      return {
        text: "Link to ",
        name: toOneLine(step.candidate.record.title),
        tail: `record ${step.candidate.record.id}`,
      };
    case "link project":
      return { text: "It is ", name: toOneLine(step.project.title) };
    case "search":
      return { text: "Search the other records" };
    case "create":
      return { text: "Make a new record" };
    case "ignore":
      if (step.what === "record")
        return { text: "Never make a project for it" };
      return {
        text:
          "isRound" in queued.issue
            ? "Never sync this repeating project"
            : queued.issue.kind === "project_completed"
              ? "Leave the record as it is, for good"
              : "Never sync this project",
      };
    case "set status":
      return { text: `Set the Status to ${proposalOf(queued.issue)}` };
    case "keep":
      return { text: "Keep both" };
    case "text":
      return {
        text: step.from === "note" ? "Only the note" : "Only the Goal",
      };
    case "type a text":
      return { text: "Type a new text" };
    case "retry":
      return {
        text:
          queued.issue.kind === "invalid_value"
            ? "It is corrected, check again"
            : "Try again",
      };
    case "none of them":
      return { text: "None of them" };
    case "skip":
      return { text: "Leave it for now" };
  }
}

export function labelFound(
  { record }: Candidate,
  heldBy: HeldBy | null,
): Label {
  return {
    text: "",
    name: toOneLine(record.title),
    tail: heldBy
      ? `record ${record.id}, ${sayHolder(heldBy)}`
      : `record ${record.id}${record.status ? `, ${toOneLine(record.status)}` : ""}`,
  };
}

export function sayFound({ found, total }: Search): string {
  return total > found.length
    ? `${found.length} of ${total}. Type more to see others.`
    : "";
}

export function sayAbout(
  item: Item,
  step: Step,
  check: LinkCheck | null,
  decisionsFile: string,
): string[] {
  return [
    ...sayStep(item, step, check, decisionsFile),
    ...sayFailed(item),
    ...sayEdited(item),
  ];
}

function sayFailed({ failed }: Item): string[] {
  return failed.length
    ? [
        `prjsync tried to change this, and it went wrong:\n${describeChanges(failed)}`,
      ]
    : [];
}

function sayEdited({ queued, notMerged, isTrial }: Item): string[] {
  const { issue } = queued;
  if (issue.kind !== "notes_merged") return [];
  return notMerged
    .filter(({ side }) => side === "goal" || !isTrial)
    .filter(({ side, text }) => !isSameText(text, issue[side]))
    .map(({ side, text }) =>
      text.trim()
        ? `The ${SIDES[side]} holds this now:\n${quoteLines(text)}`
        : `The ${SIDES[side]} is empty now.`,
    );
}

function sayStep(
  item: Item,
  step: Step,
  check: LinkCheck | null,
  decisionsFile: string,
): string[] {
  const { issue } = item.queued;
  const { record } = issue;
  if (step.kind === "ignore")
    return [
      ...("isRound" in issue && step.what === "project"
        ? ["Its later rounds are not synced either."]
        : []),
      `To undo it, take its line out of ${basename(decisionsFile)}.`,
    ];
  if (step.kind === "none of them")
    return ["The next sync can make a new project for the record."];
  if (step.kind !== "link" && step.kind !== "link project") return [];
  const linked = step.kind === "link" ? step.candidate.record : record!;
  if (check && check.kind !== "possible")
    return [describeRefusal(check, linked)];
  if (!check) return [];
  const holder = step.kind === "link" ? step.candidate.holder : null;
  return [
    ...(holder
      ? [`It belonged to another project, ${STATES[holder.state]}.`]
      : []),
    ...(isClosedStatus(linked.status) && !isChangedByRound(check, linked)
      ? ["The record is closed, so only the link is written."]
      : []),
    ...describeIgnoreList(linked, check),
    ...(check.leftOut.length ? ["In the trial, Things stays as it is."] : []),
  ];
}

function isChangedByRound({ changes }: Effects, { status }: RecordRef) {
  return changes.some(
    ({ round }) => round && (round.hasNewGoal || round.status !== status),
  );
}

export function sayConfirm(
  what: "overwrite" | "more" | "ignore",
  kind: Step["kind"],
): string {
  const isLink = kind === "link" || kind === "link project";
  return {
    overwrite: `${isLink ? "Link them" : "Write it"}? The lines with - are replaced.`,
    more: "Link them?",
    ignore: "Never ask about it again?",
  }[what];
}

export function sayState({ state, closedOn, status }: ThingsSide): string {
  switch (state) {
    case "completed":
      return `completed ${(closedOn ?? "").slice(0, 10)}`;
    case "canceled":
      return "canceled";
    case "repeating":
      return "repeats";
    case "trashed":
      return "in the Trash";
    case "open":
      return status.now;
  }
}

export function sayRecord({ nocodb, recordId }: Sides): string {
  if (!nocodb) return BOARD.noRecord;
  return recordId === null ? BOARD.newRecord : `record ${recordId}`;
}

export function sayOutcome(
  answer: Answer,
  outcome: Outcome & { kind: "settled" },
): string {
  const { proposal } = outcome.choice.choice;
  switch (answer.kind) {
    case "link":
      return `linked to record ${answer.candidate.record.id}${sayRoundChange(answer, outcome)}`;
    case "link project":
      return `it is ${quote(answer.project.title)}`;
    case "create":
      return "new record";
    case "ignore":
      return "never asked again";
    case "set status":
      return `Status is ${quote(proposal?.to ?? "")}`;
    case "keep":
      return "both texts kept";
    case "text":
      return {
        note: "only the note kept",
        goal: "only the Goal kept",
        owner: "new text",
      }[answer.from];
    case "retry":
      return "written";
    case "none of them":
      return "none of the projects";
  }
}

function sayRoundChange(
  { listed = [] }: Answer,
  { changed }: Outcome & { kind: "settled" },
): string {
  const round = [...changed.sure, ...listed].find((one) => one.round)?.round;
  if (!round) return "";
  const { before, status, hasNewGoal } = round;
  return [
    ...(status === before.status ? [] : [`, Status is ${quote(status ?? "")}`]),
    ...(hasNewGoal ? [", with the note of this round as its Goal"] : []),
  ].join("");
}

export function sayNotice(outcome: Outcome): string | null {
  if (outcome.kind !== "settled") return NOT_USED[outcome.kind];
  const { choice, changed, isStillOpen } = outcome;
  const isAsExpected =
    choice.end.outcome === "done" &&
    !choice.end.found.length &&
    !choice.end.alsoChanged.length &&
    !choice.end.why &&
    !changed.sure.length &&
    !changed.unsure.length &&
    !isStillOpen;
  return isAsExpected ? null : describeAnswer(outcome);
}

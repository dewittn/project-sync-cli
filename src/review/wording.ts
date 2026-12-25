import {
  describeEarlier,
  describeEffects,
  describeOutcome,
} from "../agent/describe-choice.ts";
import type { Choice } from "../prompts/terminal.ts";
import { shorten, widthOf } from "../prompts/text-width.ts";
import { firstLine, splitLines, toOneLine } from "../agent/one-line.ts";
import type { AreaAndText } from "../agent/background.ts";
import type {
  Candidate,
  GoneProjectEntry,
  Holder,
  PlanReport,
  ProjectRef,
  RecordRef,
} from "../planning/plan.ts";
import { withoutRequest } from "../nocodb/request-error.ts";
import { isClosedStatus } from "../planning/status.ts";
import type { Change, FinishedChoice, SyncIssue } from "../sync/result.ts";
import type { Step } from "./answers.ts";
import type {
  Changed,
  Effects,
  HeldBy,
  Item,
  LinkCheck,
  Outcome,
} from "./review.ts";
import type { Search } from "./search.ts";

const SLOW =
  "When Things or NocoDB doesn't answer, this can take half a minute or longer.";
const SIDES = { note: "note in Things", goal: "Goal in NocoDB" };
export const WORDS = {
  loading: "Reading Things and NocoDB...",
  saving: "Saving your answer...",
  nothingOpen: "Nothing is waiting for you.",
  whatToDo: "What do you want to do?",
  howToChoose: "Number or arrows, then Return. q stops and keeps your answers.",
  notOnTheList: "is not on the list",
  stopsAfterReading: `The review stops when both are read. An answer from before that is not finished yet is finished first. ${SLOW}`,
  finishing: `Finishing this answer first, then the review stops. ${SLOW}`,
  search: "Part of the record's name (nothing goes back):",
  newText: "The new text (nothing goes back):",
  secret: "That holds a part of the NocoDB token, so it is not used.",
  hidden: "The next text holds a part of the NocoDB token, so it is not shown.",
  noWords: "That has no words in it, so it is not used.",
  busy: "A sync is running at the moment, so your answer was not used. Wait until it is finished, then choose again.",
  tryAgain: "Reading both sides again...",
  inTheLog: "The request is in prjsync.log.",
  listNotRead:
    "The sync is finished, but what is waiting for you could not be read again, so the number may be out of date.",
  reviewNow: "Do you want to go through them now?",
  runReview: "Run `prjsync review` to go through them.",
  noTerminal:
    "The review asks questions, so it needs a terminal. Without one, use `prjsync report` to see what is open and `prjsync resolve` to settle it.",
  forPeople:
    "The review is for a person. Use `prjsync sync --agent` and then `prjsync resolve`. Nothing was changed.",
} as const;

export const NOW_OR_LATER: Choice[] = [
  { label: "Yes, go through them now" },
  { label: "No, later" },
];
export const LINK_OR_BACK: Choice[] = [
  { label: "Yes, link them" },
  { label: "No, go back" },
];
export const IGNORE_OR_BACK: Choice[] = [
  { label: "Yes, never ask again" },
  { label: "No, go back" },
];
export const AFTER_SEARCH: Choice[] = [
  { label: "Look with other words" },
  { label: "Go back" },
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

export function describeItem(item: Item): string {
  const { position, total, queued, question, waitsFor, background } = item;
  const { project, record } = queued.issue;
  const title = project
    ? toOneLine(project.title) || "(no title)"
    : toOneLine(record?.title ?? "") || "(no name)";
  const isKnown = project && background.hasProject(project.id);
  const about = isKnown ? background.ofProject(project.id) : {};
  return joinParts([
    `--- ${position} of ${total} ---`,
    [
      title,
      ...(project
        ? [`  ${["Things project", ...listAbout(about, "note")].join(" · ")}`]
        : [`  NocoDB ${nameRecord(record!)}`]),
    ].join("\n"),
    waitsFor
      ? `This has to wait. First comes the question which project was made for ${nameRecord(waitsFor)}. Answer that one, and this one comes back.`
      : describeMatter(item),
    question &&
      `${question.isFromAgent ? "The agent asks" : "You wrote"}: ${toOneLine(question.text)}`,
  ]);
}

function describeMatter(item: Item): string {
  const { queued, failed, retried, background, steps } = item;
  const { issue } = queued;
  const { record } = issue;
  switch (issue.kind) {
    case "unmatched_project": {
      const { length } = issue.candidates;
      return `This project has no record in NocoDB. ${length === 1 ? "One record has a similar name, so it may be the same project." : `${length} records have similar names, so one of them may be the same project.`}`;
    }
    case "ambiguous_match":
      return joinParts([
        `${toOneLine(issue.why)} A project can have only one record.`,
        listProjects("The other projects:", issue.otherProjects),
        listHeld(issue),
      ]);
    case "uuid_conflict":
      return joinParts([
        "This project has no record in NocoDB. A record with its name is there, but it holds the UUID of another project.",
        listHeld(issue),
      ]);
    case "project_completed":
      return `${toOneLine(issue.why)}\nIts record: ${nameRecord(record!)}, Status ${quote(record!.status ?? "")}.`;
    case "invalid_value":
      return issue.property === "title"
        ? "This project has no title in Things, so its record gets no name. Give it a title there, then choose 1."
        : `The area ${quote(issue.value)} is not in the list of areas in NocoDB, so it was not written. Add it to the field there, then choose 1.`;
    case "notes_merged":
      return describeMerge(issue, item);
    case "write_failed":
      return joinParts([
        failed.length > 0 &&
          `prjsync tried to change this, and it went wrong:\n${describeChanges(failed)}`,
        withoutRequest(toOneLine(issue.why)),
        retried.length > 0 &&
          (isSameList(failed, retried)
            ? "Trying again makes the same change."
            : `Trying again changes this:\n${describeChanges(retried)}`),
        steps.length === 1 && "There is nothing to choose for it here.",
      ]);
    case "unclear_creation":
      return `A sync asked Things to make a project for this record and got no clear answer. ${issue.projects.length === 1 ? "This project was made since then, and it may be the one." : "These projects were made since then, and one of them may be the one."}${background.hasRecord(record!.id) ? describeGoal(background.ofRecord(record!.id)) : ""}`;
  }
}

function isSameList(one: Change[], other: Change[]): boolean {
  return describeChanges(one) === describeChanges(other);
}

function describeMerge(
  issue: SyncIssue & { kind: "notes_merged" },
  { isTrial, ...item }: Item,
): string {
  const text = quoteLines(issue.merged);
  const isReplaceable = (issue.allowed as string[]).includes("text");
  if (!isReplaceable && isTrial)
    return `The note in Things and the Goal in NocoDB held different text, so prjsync put them together in the Goal:\n${text}\nThe project or its record was changed since then, so here you can only accept it as it is.`;
  if (!isReplaceable)
    return `The note in Things and the Goal in NocoDB held different text, so prjsync put them together:\n${text}\nOne of the two was edited since then. The next sync brings them together again, so here you can only accept it as it is.`;
  const start =
    "The note in Things and the Goal in NocoDB held different text, so prjsync put them together, the note first.";
  const notMerged = item.notMerged.filter(
    ({ side }) => side === "goal" || !isTrial,
  );
  const left = notMerged.map(
    (one) =>
      `The ${SIDES[one.side]} does not hold it yet. ${one.text.trim() ? `It holds this:\n${quoteLines(one.text)}` : "It is empty."}`,
  );
  if (left.length)
    return `${start} This is the new text:\n${text}\n${left.join("\n")}\nThe next sync tries again to write it there.`;
  if (isTrial)
    return `${start} This is the new text:\n${text}\nThe trial is on, so only the Goal in NocoDB holds it. The note in Things was not changed.`;
  return `${start} Both now hold this:\n${text}\nFor a longer edit, leave it for now and edit the note in Things. The next sync copies it to NocoDB.`;
}

export function describeStep(
  item: Item,
  step: Step,
  isIgnored = false,
): Choice {
  const { background, queued } = item;
  const { issue } = queued;
  switch (step.kind) {
    case "link":
      return {
        label: `Link it to ${quote(step.candidate.record.title)}`,
        detail: describeRecord(item, step.candidate, isIgnored),
      };
    case "link project":
      return {
        label: `It is ${quote(step.project.title)}`,
        detail:
          listAbout(background.ofProject(step.project.id), "note").join(
            " · ",
          ) || undefined,
      };
    case "text":
      return {
        label:
          step.from === "note"
            ? "Use only what was in the note"
            : "Use only what was in the Goal",
        detail: firstLine(step.text),
      };
    case "ignore":
      if (step.what === "record")
        return { label: "Never make a project for this record" };
      return {
        label:
          issue.kind === "project_completed"
            ? "Leave the record as it is, and never ask again"
            : "Never sync this project",
      };
    case "set status":
      return {
        label: `Set the Status of the record to ${quote(proposalOf(issue))}`,
      };
    case "retry":
      return {
        label:
          issue.kind === "invalid_value"
            ? "I have corrected it, so check again and write it"
            : "Try again",
      };
    case "none of them":
      return {
        label: "None of them",
        detail: "The next sync can then make a new project for the record.",
      };
    default:
      return { label: SIMPLE_LABELS[step.kind] };
  }
}

const SIMPLE_LABELS = {
  create: "Make a new record for it in NocoDB",
  keep: "Keep the text",
  search: "Look for another record in NocoDB",
  "type a text": "Type a new text, on one line",
  skip: "Leave it for now",
};

export function describeFound(
  item: Item,
  candidate: Candidate,
  heldBy: HeldBy | null,
  isIgnored: boolean,
): Choice {
  const detail = describeRecord(item, candidate, isIgnored);
  return {
    label: quote(candidate.record.title),
    detail: heldBy ? `${detail} · ${sayHolder(heldBy)}` : detail,
  };
}

export function describeSearch(
  { found, total }: Search,
  words: string,
): string {
  const typed = quote(words);
  if (!total) return `No record has ${typed} in its name.`;
  if (total > found.length)
    return `${total} records have ${typed} in their name. These are the first ${found.length}. Look with more of the name to see fewer.`;
  return total === 1
    ? `One record has ${typed} in its name.`
    : `${total} records have ${typed} in their name.`;
}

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

export function describeLink(
  project: ProjectRef,
  record: RecordRef,
  effects: Effects & { holder: Holder | null },
): string {
  const { holder, changes, leftOut, clears, passedOver, stopsIgnoring } =
    effects;
  const isAlready = ({ id }: RecordRef) =>
    effects.alreadyIgnored.some((one) => one.id === id);
  return joinParts([
    `Linking ${quote(project.title)} to ${nameRecord(record)} changes this:`,
    describeChanges(changes),
    leftOut.length > 0 &&
      `This would change in Things too, but the trial is on, so it stays as it is:\n${describeChanges(leftOut)}`,
    holder &&
      `The record belonged to another project so far, ${STATES[holder.state]}.`,
    isClosedStatus(record.status) &&
      `The record is ${quote(record.status ?? "")}, so its name and its Goal stay as they are.`,
    [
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
    ].join("\n"),
  ]);
}

export function describeIgnoring(
  { queued }: Item,
  what: "project" | "record",
  file: string,
): string {
  const { project, record, kind } = queued.issue;
  const start =
    what === "record"
      ? `No project is made for ${nameRecord(record!)}, and you are not asked about it again.`
      : kind === "project_completed"
        ? `The record of ${quote(project.title)} stays as it is, and you are not asked about it again.`
        : `${quote(project!.title)} gets no record, and you are not asked about it again.`;
  return `${start} To undo that later, take its line out of ${file}.`;
}

const NOT_USED = {
  changed:
    "This has changed since it was shown, so your answer was not used. This is how it is now.",
  gone: "This was settled in the meantime, or what it was about has changed. Your answer was not used.",
  "not corrected": "It is not corrected yet, so your answer changed nothing.",
};

export function describeAnswer(outcome: Outcome): string {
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
    ...(sure.length
      ? [`This was changed:\n${describeChanges(sure, AFTERWARDS)}`]
      : []),
    ...(unsure.length
      ? [`This may have been changed:\n${describeChanges(unsure, AFTERWARDS)}`]
      : []),
  ];
}

export function describeEndByFailure(
  answered: number,
  reason: string | null,
): string {
  return [
    reason === null
      ? "Reading again went wrong too, so the review stops here."
      : `Reading again went wrong, so the review stops here. ${describeProblem(reason)}`,
    ...(answered ? [`${countSaved(answered)}.`] : []),
    "Run `prjsync review` to go on.",
  ].join(" ");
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

const BEFOREHAND = { old: "now", new: "then" };
const AFTERWARDS = { old: "before", new: "now" };

function describeChanges(changes: Change[], labels = BEFOREHAND): string {
  return changes.flatMap((change) => describeChange(change, labels)).join("\n");
}

function describeChange(
  { side, action, recordId, old, new: next }: Change,
  labels: typeof BEFOREHAND,
): string[] {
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
      ...showValue(`    ${labels.old}`, before),
      ...(after
        ? showValue(`    ${labels.new}`, after)
        : [`    ${labels.new}: (empty)`]),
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

function describeRecord(
  { background }: Item,
  { record }: Candidate,
  isIgnored: boolean,
): string {
  const about = background.hasRecord(record.id)
    ? background.ofRecord(record.id)
    : {};
  return [
    `record ${record.id}`,
    record.status === null ? "no Status" : toOneLine(record.status),
    ...listAbout(about, "Goal"),
    ...(isIgnored ? ["on the ignore list"] : []),
  ].join(" · ");
}

function listAbout({ area, text }: AreaAndText, name: string): string[] {
  return [
    ...(area ? [`area ${area}`] : []),
    ...(text ? [`${name}: ${text}`] : []),
  ];
}

function describeGoal({ text }: AreaAndText): string {
  return text ? ` The Goal of the record: ${text}` : "";
}

function listProjects(label: string, projects: ProjectRef[]): string {
  if (!projects.length) return "";
  return [label, ...projects.map(({ title }) => `  ${quote(title)}`)].join(
    "\n",
  );
}

function listHeld({ candidates }: SyncIssue): string {
  return candidates
    .filter(({ canLink }) => !canLink)
    .map(({ record, holder }) =>
      holder
        ? `${capitalize(nameRecord(record))} belongs to another project, ${STATES[holder.state]}, so it can't be linked.`
        : `${capitalize(nameRecord(record))} can't be linked.`,
    )
    .join("\n");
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
    ...lines.slice(0, MAX_LINES).map((line) => `      | ${toOneLine(line)}`),
    ...(more > 0 ? [`      (and ${more} more lines)`] : []),
  ].join("\n");
}

function joinParts(parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join("\n\n");
}

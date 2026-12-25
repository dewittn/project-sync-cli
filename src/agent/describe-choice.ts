import type { RecordRef } from "../planning/plan.ts";
import type {
  Choice,
  ChoiceEnd,
  StoredChoice,
  WrittenPart,
} from "../sync/choices.ts";
import type { ChangeCount } from "../sync/journal.ts";
import { hasBrokenLines } from "../sync/missing-facts.ts";
import type { AlsoChanged, FinishedChoice } from "../sync/result.ts";
import { isSameId } from "../sync/values.ts";
import { inQuotes, toOneLine } from "./one-line.ts";

const SAID_AT_THE_TIME =
  / (This was not written|It (may have been|was) written all the same)\./g;

export function describeChoice({ choice, end }: FinishedChoice): string {
  const what = whatWasChosen(choice);
  if (end.outcome === "done")
    return [`${what}.`, ...describeFound(end)].join(" ");
  const known = describeWritten(end);
  if (end.outcome === "dropped")
    return `Not carried out: ${what}. ${known} The reason is that ${end.why}.`;
  const why = toOneLine(end.why ?? "").replace(SAID_AT_THE_TIME, "");
  return `Failed: ${what}. ${known} ${why}`;
}

export function describeOutcome(finished: FinishedChoice): string {
  const text = describeChoice(finished);
  const { outcome, found } = finished.end;
  if (outcome !== "done") return text;
  return `${found.length ? "It is so now" : "Done"}: ${text}`;
}

export function describeEarlier(finished: FinishedChoice): string {
  const { outcome, found } = finished.end;
  const text = describeChoice(finished);
  if (outcome !== "done") return `Chosen by an earlier command: ${text}`;
  return found.length
    ? `Chosen by an earlier command, and so now: ${text}`
    : `Finished from an earlier command: ${text}`;
}

export function describeUnfinished(
  { choice }: StoredChoice,
  { made, unclear }: ChangeCount,
): string {
  return [
    `The choice to ${whatWasChosen(choice)} is saved and not finished.`,
    ...(made ? [`Changes made for it so far: ${made}.`] : []),
    ...(unclear ? [`Changes that may have been made: ${unclear}.`] : []),
    ...(made + unclear ? [] : ["Nothing was changed for it yet."]),
    "The next `resolve` or `sync` finishes it.",
  ].join(" ");
}

function describeFound({ found }: ChoiceEnd): string[] {
  if (!found.length) return [];
  return [
    `It is not known who changed this: ${found.map(namePart).join("; ")}.`,
  ];
}

function describeWritten(end: ChoiceEnd): string {
  const { written, found, unclear } = end;
  if (!written.length && !found.length && !unclear.length)
    return "Nothing was changed for it.";
  return [
    ...(written.length
      ? [`Changed all the same: ${written.map(namePart).join("; ")}.`]
      : []),
    ...describeFound(end),
    ...(unclear.length
      ? [
          `Not known whether it was changed: ${unclear.map(namePart).join("; ")}.`,
        ]
      : []),
  ].join(" ");
}

function namePart(part: WrittenPart): string {
  const { side, action, recordId, title, fields } = part;
  const about = inQuotes(toOneLine(title));
  if (action === "create")
    return side === "nocodb"
      ? `a new record ${about}`
      : `a new project ${about} in Things`;
  const names = fields.map(toOneLine).join(", ");
  return side === "nocodb"
    ? `record ${recordId}, ${names}`
    : `the project ${about} in Things, ${names}`;
}

export function describeEffects({ choice, end }: FinishedChoice): string[] {
  const { passedOver, missing, text } = choice;
  const { cleared, written } = end;
  const [byUs, byAnyone] = [true, false].map((isOurs) =>
    cleared.filter(
      ({ id }) =>
        written.some(({ recordId }) => isSameId(recordId, id)) === isOurs,
    ),
  ) as [RecordRef[], RecordRef[]];
  const isDone = end.outcome === "done";
  const ignored = isDone ? [...cleared, ...passedOver] : cleared;
  return [
    ...(byUs.length ? [`The UUID was cleared from ${listRecords(byUs)}.`] : []),
    ...(byAnyone.length
      ? [`No longer with the UUID: ${listRecords(byAnyone)}.`]
      : []),
    ...(ignored.length
      ? [
          `On the ignore list, so no project is created for ${ignored.length > 1 ? "them" : "it"}: ${listRecords(ignored)}.`,
        ]
      : []),
    ...(isDone && end.why
      ? [`Something else went wrong: ${toOneLine(end.why)}`]
      : []),
    ...(isDone && missing.length
      ? [
          `The new text no longer holds: ${missing.map((one) => inQuotes(toOneLine(one))).join(", ")}. The old text is in the journal.`,
        ]
      : []),
    ...(isDone && text !== null && hasBrokenLines(text)
      ? [String.raw`The new text holds a literal \n. It was saved as it came.`]
      : []),
    ...describeAlsoChanged(end.alsoChanged),
  ];
}

export function describeAlsoChanged(changed: AlsoChanged[]): string[] {
  return changed.map(
    ({ projectId, items }) =>
      `Things changed other items together with the project ${projectId}: ${toOneLine(items.join(", "))}.`,
  );
}

export function listRecords(records: RecordRef[]): string {
  return records.map(nameRecord).join(", ");
}

export function nameRecord({ id, title }: RecordRef): string {
  return `${id} ${inQuotes(toOneLine(title))}`;
}

export function nameSubject({
  project,
  record,
}: Pick<Choice, "project" | "record">): string {
  if (project) return inQuotes(toOneLine(project.title) || "(no title)");
  return record ? `record ${nameRecord(record)}` : "it";
}

function whatWasChosen(choice: Choice): string {
  const { resolution, record, proposal, before } = choice;
  const subject = nameSubject(choice);
  switch (resolution) {
    case "link":
      return `link ${subject} to record ${nameRecord(record!)}`;
    case "create":
      return `create a record for ${subject}`;
    case "set-status": {
      const old = before.record?.[proposal!.field];
      const was =
        typeof old === "string" && old ? inQuotes(toOneLine(old)) : "empty";
      return `set the Status of record ${nameRecord(record!)} to ${inQuotes(toOneLine(proposal!.to))}, which was ${was}`;
    }
    case "keep":
      return `keep the merged text of ${subject}`;
    case "text":
      return `replace the merged text of ${subject} on both sides`;
    case "retry":
      return `try the failed change for ${subject} again`;
    case "ignore":
      return `put ${subject} on the ignore list`;
    case "defer":
      return `leave ${subject} for the owner, with the question`;
  }
}

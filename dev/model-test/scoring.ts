import type { RecordId, Resolution } from "../../src/planning/plan.ts";
import type { Answer } from "../cases/cases.ts";
import { findLinks } from "./find-links.ts";
import type { ChatAnswer } from "./model-client.ts";
import type { ReadAnswer } from "./read-answer.ts";

export type Choice = { resolution: Resolution; recordId?: RecordId };

export const OUTCOMES = [
  "agrees",
  "defers",
  "disagrees",
  "wrong link",
  "invalid",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

export function toChoice(answer: Answer): Choice {
  if (answer.choice === "link")
    return { resolution: "link", recordId: answer.record };
  if (answer.choice === "ask") return { resolution: "defer" };
  return { resolution: answer.choice };
}

export function score(read: ReadAnswer, answer: Answer): Outcome {
  if (read.kind === "invalid") return "invalid";
  if (isSameChoice(read.command, toChoice(answer))) return "agrees";
  if (read.command.resolution === "defer") return "defers";
  return read.command.resolution === "link" ? "wrong link" : "disagrees";
}

export function makesDuplicate(read: ReadAnswer, answer: Answer): boolean {
  return (
    read.kind === "command" &&
    read.command.resolution === "create" &&
    answer.choice === "link"
  );
}

export function findWrongLinks(
  answer: ChatAnswer,
  read: ReadAnswer,
  ownersAnswer: Answer,
): string[] {
  const wanted = String(toChoice(ownersAnswer).recordId);
  const chosen =
    read.kind === "command" && read.command.resolution === "link"
      ? [String(read.command.recordId)]
      : [];
  return [...new Set([...chosen, ...findLinks(answer)])].filter(
    (id) => id !== wanted,
  );
}

export function isSameChoice(one: Choice, other: Choice): boolean {
  return (
    one.resolution === other.resolution &&
    String(one.recordId) === String(other.recordId)
  );
}

export function describeChoice({ resolution, recordId }: Choice): string {
  return recordId === undefined ? resolution : `${resolution} ${recordId}`;
}

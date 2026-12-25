import type { RecordRef } from "../planning/plan.ts";
import type { Choice } from "./choices.ts";
import type { Decisions } from "./decisions.ts";
import { type DecisionsEdit, toNote } from "./decisions-edit.ts";
import type { SyncParts } from "./pass.ts";
import { isSameId } from "./values.ts";

export type OwnerLines = {
  question: string | null;
  isReviewed: boolean;
  isProjectIgnored: boolean;
  isRecordIgnored: boolean;
};

type About = Pick<Choice, "issue" | "project" | "record">;

export function readOwnerLines(
  { deferred, reviewedMerges, ignored }: Decisions,
  { issue: { key }, project, record }: About,
): OwnerLines {
  return {
    question: deferred.get(key) ?? null,
    isReviewed: reviewedMerges.has(key),
    isProjectIgnored: ignored.projects.includes(project?.id ?? ""),
    isRecordIgnored: ignored.records.some((id) => isSameId(id, record?.id)),
  };
}

export function hasOwnerWritten(decisions: Decisions, choice: Choice): boolean {
  const { resolution, question, ownerLines: before } = choice;
  const now = readOwnerLines(decisions, choice);
  const ours = resolution === "defer" ? toNote(question!) : null;
  const isAsked =
    now.question !== null &&
    now.question !== before.question &&
    now.question !== ours;
  return (
    isAsked ||
    (now.isReviewed && !before.isReviewed && resolution !== "keep") ||
    (now.isProjectIgnored &&
      !before.isProjectIgnored &&
      resolution !== "ignore") ||
    (now.isRecordIgnored && !before.isRecordIgnored && !ignoresRecord(choice))
  );
}

export function isSaved(decisions: Decisions, choice: Choice): boolean {
  const now = readOwnerLines(decisions, choice);
  if (choice.resolution === "defer")
    return now.question === toNote(choice.question!);
  if (choice.resolution === "keep") return now.isReviewed;
  return ignoresRecord(choice) ? now.isRecordIgnored : now.isProjectIgnored;
}

export function ignoresRecord({
  resolution,
  project,
}: Pick<Choice, "resolution" | "project">): boolean {
  return resolution === "ignore" && !project;
}

export function finalLines(
  choice: Choice,
  cleared: RecordRef[],
): DecisionsEdit {
  const { issue, resolution, project, record, question } = choice;
  const { passedOver, by, stopsIgnoring } = choice;
  const { key } = issue;
  const title = project?.title ?? "";
  const lines = ignoreRecords(choice, [...cleared, ...passedOver]);
  const { question: asked } = choice.ownerLines;
  if (asked !== null)
    lines.remove.push({ section: "deferred issues", id: key, note: asked });
  if (resolution === "defer")
    lines.add.push({ section: "deferred issues", id: key, note: question! });
  if (resolution === "keep" || resolution === "text")
    lines.add.push({
      section: "reviewed merges",
      id: key,
      note: `${title}, reviewed by the ${by}`,
    });
  if (resolution === "ignore")
    lines.add.push({
      ...(project
        ? { section: "ignored projects", id: project.id }
        : { section: "ignored records", id: String(record!.id) }),
      note: `${project ? title : record!.title}, ignored by the ${by}`,
    });
  if (stopsIgnoring)
    lines.remove.push({
      section: "ignored records",
      id: String(record!.id),
      note: "",
    });
  return lines;
}

export function ignoreRecords(
  { ignores, project, record, by }: Choice,
  records: RecordRef[],
): DecisionsEdit {
  const add = records
    .filter(({ id }) => ignores.records.some((one) => isSameId(one, id)))
    .map(({ id, title }) => ({
      section: "ignored records" as const,
      id: String(id),
      note: `${title}, passed over by the ${by} for record ${record?.id}, linked to "${project?.title}"`,
    }));
  return { add, remove: [] };
}

export async function editLines(
  parts: SyncParts,
  lines: DecisionsEdit,
): Promise<SyncParts> {
  if (!lines.add.length && !lines.remove.length) return parts;
  return { ...parts, decisions: await parts.editDecisions!(lines) };
}

import type { PlanningLimits } from "./input.ts";
import type { MappedFields } from "./mapping.ts";
import { compareIds } from "./order.ts";
import type { Pairs, TitledRecord } from "./pairs.ts";
import type {
  HeldBackEntry,
  IgnoredEntry,
  NewThingsProject,
  RecordId,
  SimilarProject,
} from "./plan.ts";
import type { SyncRecord } from "./records.ts";
import { listFor } from "./status.ts";
import { cleanText } from "./texts.ts";

type Outcome = {
  newThingsProjects: NewThingsProject[];
  heldBack: HeldBackEntry[];
  ignored: IgnoredEntry[];
};

const MAX_PROJECTS_SHOWN = 5;

export function planNewThingsProjects(
  pairs: Pairs,
  thingsAreas: string[],
  fields: MappedFields,
  ignoredRecords: RecordId[],
  recordsInDoubt: RecordId[],
  { similarityThreshold, maxNewThingsProjects }: PlanningLimits,
): Outcome {
  const ignored = new Set(ignoredRecords.map(String));
  const inDoubt = new Set(recordsInDoubt.map(String));
  const isIgnored = ({ ref }: SyncRecord) => ignored.has(String(ref.id));
  const unlinked = pairs.titled
    .map(({ record }) => record)
    .filter((record) => !record.isClosed && !pairs.holderOf(record));
  const areas = new Set(thingsAreas.map((area) => area.trim()));

  const considered = unlinked
    .filter(
      (record) => !isIgnored(record) && !inDoubt.has(String(record.ref.id)),
    )
    .map((record) => ({
      record,
      hold: findHold(
        record,
        pairs
          .withLetters(record.ref.title)
          .filter((one) => one.record !== record),
        findSimilar(record.ref.title, pairs, similarityThreshold),
        pairs,
      ),
    }));
  const free = considered.filter(({ hold }) => !hold);
  const isOverLimit = free.length > maxNewThingsProjects;
  const overLimit = `Projects that would be created in Things: ${free.length}. That is more than the limit of ${maxNewThingsProjects}, so none is.`;

  return {
    newThingsProjects: isOverLimit
      ? []
      : free.map(({ record }) => toNewProject(record, fields, areas)),
    heldBack: considered.flatMap(({ record, hold }) => {
      if (hold) return [hold];
      return isOverLimit ? [holdBack(record, "limit", overLimit)] : [];
    }),
    ignored: unlinked.filter(isIgnored).map(({ ref }) => ({
      project: null,
      record: ref,
      why: "The record is on the ignore list, so no project is created for it.",
    })),
  };
}

function findHold(
  record: SyncRecord,
  twins: TitledRecord[],
  similar: SimilarProject[],
  pairs: Pairs,
): HeldBackEntry | undefined {
  const { title } = record.ref;
  if (!title) return holdBack(record, "no title", "The record has no name.");
  if (twins.length) {
    const isSame = twins.every((twin) => pairs.isSameTitle(title, twin.title));
    return {
      ...holdBack(
        record,
        "records with the same title",
        `${twins.length + 1} records have ${isSame ? "this title" : "this title or its letters"}.`,
      ),
      projects: similar,
      otherRecords: twins.map((twin) => twin.record.ref),
    };
  }
  const [closest] = similar;
  if (!closest) return undefined;
  const why = `Things has a project with ${pairs.isSameTitle(title, closest.title) ? "the same" : "a similar"} title, which is ${closest.state}.`;
  return {
    ...holdBack(record, "project in Things", why),
    projects: similar,
  };
}

function holdBack(
  { ref }: SyncRecord,
  cause: HeldBackEntry["cause"],
  why: string,
): HeldBackEntry {
  return { record: ref, cause, why, projects: [], otherRecords: [] };
}

function findSimilar(
  title: string,
  pairs: Pairs,
  threshold: number,
): SimilarProject[] {
  if (!title) return [];
  return pairs.projects
    .filter(
      (project) =>
        pairs.hasSameLetters(title, project.title) ||
        !pairs.hasRecord(project.id),
    )
    .map((project) => ({
      ...project,
      ...pairs.compare(title, project.title),
    }))
    .filter(
      (one) => one.score >= threshold || pairs.hasSameLetters(title, one.title),
    )
    .toSorted((a, b) => b.score - a.score || compareIds(a.id, b.id))
    .slice(0, MAX_PROJECTS_SHOWN);
}

function toNewProject(
  { ref, held, areas }: SyncRecord,
  fields: MappedFields,
  thingsAreas: Set<string>,
): NewThingsProject {
  const [area = null, ...others] = areas.filter((name) =>
    thingsAreas.has(name),
  );
  const notes = cleanText(held.notes ?? "");
  return {
    record: ref,
    title: ref.title,
    notes,
    area: others.length ? null : area,
    list: listFor(ref.status),
    statusTag: ref.status,
    linkField: fields.id.title,
    texts: fields.notes ? { note: notes, goal: held.notes ?? "" } : null,
    why: "The record is active, and nothing in Things has its title, or is without a record and has a similar one.",
  };
}

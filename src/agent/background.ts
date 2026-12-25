import { Failure } from "../failure.ts";
import { findPassedOver } from "../planning/choice.ts";
import type { PlanningInput } from "../planning/input.ts";
import { resolveMapping } from "../planning/mapping.ts";
import type {
  Candidate,
  ProjectRef,
  RecordId,
  RecordRef,
} from "../planning/plan.ts";
import { readRecords } from "../planning/records.ts";
import { firstLine, toOneLine } from "./one-line.ts";

export type AreaAndText = { area?: string; text?: string };

export type Background = {
  ofProject: (id: string) => AreaAndText;
  ofRecord: (id: RecordId) => AreaAndText;
  hasProject: (id: string) => boolean;
  hasRecord: (id: RecordId) => boolean;
  passedOver: (candidate: Candidate, project: ProjectRef) => RecordRef[];
};

export function readBackground(input: PlanningInput): Background {
  const { open, closed, setAside } = input.things;
  const fields = resolveMapping(input.table, input.fieldMappings);
  const projects = new Map([
    ...setAside.map(({ id }) => [id, {}] as const),
    ...[...open, ...closed].map(
      ({ id, area, notes }) => [id, describe(area ?? "", notes)] as const,
    ),
  ]);
  const read = readRecords(input, fields);
  const records = new Map(
    read.map(({ ref, areas, held }) => [
      ref.id,
      describe(areas.join(", "), held.notes ?? ""),
    ]),
  );
  return {
    ofProject: (id) => find(projects, id, "project"),
    ofRecord: (id) => find(records, id, "record"),
    hasProject: (id) => projects.has(id),
    hasRecord: (id) => records.has(id),
    passedOver: (candidate, project) =>
      findPassedOver(input, candidate, project),
  };
}

function describe(areas: string, notes: string): AreaAndText {
  const [area, text] = [toOneLine(areas), firstLine(notes)];
  return { ...(area ? { area } : {}), ...(text ? { text } : {}) };
}

function find<Id>(
  known: Map<Id, AreaAndText>,
  id: Id,
  kind: string,
): AreaAndText {
  const found = known.get(id);
  if (!found)
    throw new Failure(
      `The issue names the ${kind} ${String(id)}, which the plan was not made from.`,
    );
  return found;
}

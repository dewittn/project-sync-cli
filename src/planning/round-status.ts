import type { ClosedProject } from "../things/projects.ts";
import type { MappedFields } from "./mapping.ts";
import type { SyncRecord } from "./records.ts";
import { endOf, isClosedRound, type Round, type Rounds } from "./rounds.ts";
import { completedStatus, isClosedStatus, isEndedStatus } from "./status.ts";

export type StatusTools = {
  rounds: Rounds;
  fields: MappedFields;
  newRoundStatus: string;
};

export type Arrival = {
  record: SyncRecord;
  isBack: boolean;
  needsOption: boolean;
};

type EndState = "written" | "not written" | "unknown";

export function arriveAt(
  project: Round,
  record: SyncRecord,
  { rounds, fields, newRoundStatus }: StatusTools,
): Arrival {
  const { ref, projectId } = record;
  const { options = [] } = fields.status;
  const back = rounds.goBack(project, projectId, ref.id, ref.status);
  const isKept = back?.status && options.includes(back.status);
  const status = isKept ? back.status : ref.status;
  const isNew = projectId !== project.id && back?.projectId !== project.id;
  const isReopened = isNew && !isClosedRound(project) && isEndedStatus(status);
  return {
    record: {
      ...record,
      ref: { ...ref, status: isReopened ? newRoundStatus : status },
    },
    isBack: back !== null,
    needsOption: isReopened && !options.includes(newRoundStatus),
  };
}

export function staysClosed(
  project: Round,
  record: SyncRecord,
  tools: StatusTools,
): boolean {
  if (record.projectId === project.id) return record.isClosed;
  const { record: arrived, needsOption } = arriveAt(project, record, tools);
  return needsOption || isClosedStatus(arrived.ref.status);
}

export function findEnd(
  project: ClosedProject,
  { ref, projectId }: SyncRecord,
  rounds: Rounds,
): EndState {
  if (ref.status === completedStatus(project.closedOn)) return "written";
  const known = rounds
    .knownOf(project.id, ref.id)
    .filter(({ endedAt }) => endedAt === endOf(project));
  if (known.some(({ end }) => end === "written")) return "written";
  const unclear = known.findLast(({ end }) => end === "unclear");
  if (!unclear) return "not written";
  const { before } = unclear.move!;
  if (before.projectId !== project.id) {
    const hasArrived =
      projectId === project.id ||
      rounds.hasLeftSince(project.id, ref.id, unclear);
    return hasArrived ? "written" : "not written";
  }
  return before.status === ref.status ? "not written" : "unknown";
}

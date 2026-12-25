import type { PlanningInput } from "../../src/planning/input.ts";
import type { ClosedProject } from "../../src/things/projects.ts";
import { latestRound } from "./round-history.ts";

type Place = { projectId: string; status: string };
type Write = {
  from: Place;
  to: Place;
  end: string | null;
  isMove: boolean;
  isUnclear: boolean;
};

export type Memory = { ended: Set<string>; writes: Write[] };

export type Expected = Place & {
  isAsked: boolean;
  write: Write | null;
  memory: Memory;
};

const ENDED = /^(Comp|Canc)/;

const statusOf = ({ closedOn }: ClosedProject) =>
  `Completed: ${closedOn.slice(0, 4)}`;
const nameEnd = ({ id, round }: ClosedProject) => `${id} ${round!.closedAt}`;
const ageOf = (projectId: string) => Number(projectId.replace("Round", ""));

export function expectAfterSync(
  input: PlanningInput,
  { ended, writes }: Memory,
): Expected {
  const [record] = input.records;
  const from = {
    projectId: String(record!["Things UUID"]),
    status: String(record!.Status),
  };
  const memory: Memory = { ended: new Set(ended), writes };
  const { closed, setAside } = input.things;
  const own = closed.find(({ id }) => id === from.projectId);
  if (own?.state === "completed" && isEndKnown(own, from, memory))
    memory.ended.add(nameEnd(own));
  const latest = latestRound(input);
  if (!latest) return { ...from, isAsked: false, write: null, memory };

  const undone = undo(input, from, writes);
  const isInTrash = setAside.some(({ id }) => id === from.projectId);
  const isBack =
    undone.projectId === latest.id ||
    (isInTrash && ageOf(from.projectId) > ageOf(latest.id));
  if (isBack) memory.writes = undone.writes;
  const wasHere = undone.projectId === latest.id;
  const status = isBack ? undone.status : from.status;
  const place = {
    projectId: wasHere ? latest.id : from.projectId,
    status:
      !wasHere && !("state" in latest) && ENDED.test(status)
        ? "On Deck"
        : status,
  };
  if (!("state" in latest) || latest.state !== "completed")
    return finish(place.status, null);
  const end = nameEnd(latest);
  if (isEndKnown(latest, place, memory)) {
    memory.ended.add(end);
    return finish(place.status, end);
  }
  const unclear = writes.findLast((one) => one.end === end && one.isUnclear);
  const isAsked =
    unclear?.isMove === false && unclear.from.status !== place.status;
  if (isAsked) return { ...finish(place.status, null), isAsked };
  memory.ended.add(end);
  return finish(statusOf(latest), end);

  function finish(now: string, endWritten: string | null): Expected {
    const to = { projectId: latest!.id, status: now };
    const start = isBack
      ? { projectId: undone.projectId, status: undone.status }
      : from;
    const isSame = to.projectId === start.projectId && now === start.status;
    const isMove = to.projectId !== from.projectId;
    const write = isSame
      ? null
      : { from: start, to, end: endWritten, isMove, isUnclear: false };
    return {
      ...to,
      isAsked: false,
      write,
      memory: {
        ...memory,
        writes: write ? [...memory.writes, write] : memory.writes,
      },
    };
  }
}

function isEndKnown(
  round: ClosedProject,
  { projectId, status }: Place,
  { ended, writes }: Memory,
): boolean {
  const end = nameEnd(round);
  const hasArrivedWithIt = writes.some(
    (one) => one.end === end && one.isUnclear && one.isMove,
  );
  return (
    status === statusOf(round) ||
    ended.has(end) ||
    (hasArrivedWithIt && projectId === round.id)
  );
}

function undo(
  { things }: PlanningInput,
  { projectId, status }: Place,
  writes: Write[],
): Place & { writes: Write[] } {
  const isThere = (id: string) =>
    [...things.open, ...things.closed].some((one) => one.id === id);
  const left = [...writes];
  let now: Place = { projectId, status };
  let isMovedByOwner = false;
  while (!isThere(now.projectId) && left.length) {
    const { from, to, isMove, isUnclear } = left.pop()!;
    if (to.projectId !== now.projectId) continue;
    if (!isMove && isUnclear && from.status === now.status) continue;
    if (to.status !== now.status) isMovedByOwner = true;
    now = {
      projectId: from.projectId,
      status: isMovedByOwner ? now.status : from.status,
    };
  }
  return { ...now, writes: left };
}

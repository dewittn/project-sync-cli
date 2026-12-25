import { expect, test } from "bun:test";
import { applyPlan, noteRound } from "../../dev/planning/apply-plan.ts";
import { seededRandom } from "../../dev/planning/generate.ts";
import {
  expectAfterSync,
  type Expected,
  type Memory,
} from "../../dev/planning/expected-round.ts";
import { latestRound, RoundHistory } from "../../dev/planning/round-history.ts";
import type { PlanningInput } from "./input.ts";
import { makePlan } from "./make-plan.ts";
import type { Plan } from "./plan.ts";
import { cleanText } from "./texts.ts";

const HISTORIES = 1500;
const SYNCS = 12;

const stateOf = ({ records, things }: PlanningInput) => ({
  records: records.map((row) => ({ ...row, Goal: String(row.Goal ?? "") })),
  open: things.open,
  closed: things.closed,
});

const writesOf = ({ projects, newThingsProjects }: Plan) => [
  ...projects.filter(
    ({ recordChanges, note, tags }) => recordChanges.length || note || tags,
  ),
  ...newThingsProjects,
];

function textsIn({ records, things }: PlanningInput): string[] {
  return [
    ...records.map(({ Goal }) => String(Goal ?? "")),
    ...[...things.open, ...things.closed].map(({ notes }) => notes),
  ].map(cleanText);
}

type Stopped = { input: PlanningInput; memory: Memory };

function stopSomewhere(
  input: PlanningInput,
  plan: Plan,
  { write, memory }: Expected,
  before: Memory,
  isTrue: () => boolean,
): Stopped {
  const [isWritten, isConfirmed, isNoted] = [isTrue(), isTrue(), isTrue()];
  const part: Plan = {
    ...plan,
    projects: plan.projects.map((decided) => ({
      ...decided,
      recordChanges: isWritten ? decided.recordChanges : [],
      note: isWritten && isTrue() ? decided.note : null,
      tags: isWritten && isTrue() ? decided.tags : null,
      texts: null,
    })),
  };
  const stopped = applyPlan(
    input,
    part,
    undefined,
    undefined,
    () => isConfirmed,
  );
  if (!isWritten && isNoted)
    for (const { project, record, round } of plan.projects)
      if (round) noteRound(stopped, project.id, round, record!.id, false);
  const end = write?.end;
  const isUnclear = end && !(isWritten && isConfirmed);
  const ended = new Set(memory.ended);
  const isEndNew = end && !before.ended.has(end);
  if (isUnclear && isEndNew) ended.delete(end);
  const sent = write && { ...write, isUnclear: !(isWritten && isConfirmed) };
  const isTold = sent && !isWritten && isNoted && !sent.isMove;
  const landed = sent ? [...memory.writes.slice(0, -1), sent] : memory.writes;
  const unlanded = isTold ? [...before.writes, sent] : before.writes;
  return {
    input: stopped,
    memory: { ended, writes: isWritten ? landed : unlanded },
  };
}

const isEndedBefore = ({ ended }: Memory, projectId: string) =>
  [...ended].some((end) => end.startsWith(`${projectId} `));

test("Twelve rounds and more, at random, with rounds that are deleted, reopened and completed again, and syncs that stop: one record with the right UUID, Status and tag after every sync, and one question when an end is uncertain", () => {
  const seen = { asked: 0, restored: 0, endedAgain: 0 };
  for (let seed = 1; seed <= HISTORIES; seed++) {
    const random = seededRandom(seed);
    const history = new RoundHistory(random, seed % 2 === 0);
    let memory: Memory = { ended: new Set(), writes: [] };
    for (let sync = 0; sync < SYNCS; sync++) {
      const where = { seed, sync };
      const before = history.input;
      const expected = expectAfterSync(before, memory);
      const plan = makePlan(before);
      const round = plan.projects.find((one) => one.round)?.round;
      if (expected.isAsked) seen.asked++;
      if (round?.isBack && round.status !== round.before.status)
        seen.restored++;
      if (round?.endedAt && isEndedBefore(memory, expected.projectId))
        seen.endedAgain++;
      const kinds = new Set(plan.issues.map(({ kind }) => kind));
      if (seed % 2 === 0) kinds.delete("notes_merged");
      expect({ where, kinds: [...kinds] }).toEqual({
        where,
        kinds: expected.isAsked ? ["project_completed"] : [],
      });

      const after = applyPlan(before, plan);
      expect(after.records).toHaveLength(1);
      const { status, projectId } = expected;
      expect({
        where,
        status: after.records[0]!.Status,
        projectId: after.records[0]!["Things UUID"],
      }).toEqual({ where, status, projectId });
      const latest = latestRound(after);
      if (
        latest &&
        !("state" in latest) &&
        !/^On Hold|^Canc|^Comp/.test(status)
      )
        expect({ where, tags: latest.tags }).toEqual({ where, tags: [status] });
      const again = makePlan(after);
      expect({ where, writes: writesOf(again) }).toEqual({ where, writes: [] });

      history.input = after;
      if (random() < 0.5) {
        const stopped = stopSomewhere(
          before,
          plan,
          expected,
          memory,
          () => random() < 0.5,
        );
        const resumed = applyPlan(stopped.input, makePlan(stopped.input));
        expect({ where, ...stateOf(resumed) }).toEqual({
          where,
          ...stateOf(after),
        });
        const isResumed = random() < 0.5;
        const isMoved = !isResumed && random() < 0.7;
        history.input = isResumed ? resumed : stopped.input;
        memory = isResumed
          ? expectAfterSync(stopped.input, stopped.memory).memory
          : stopped.memory;
        if (isMoved) history.moveCard();
      } else memory = expected.memory;
      history.live(Math.floor(random() * 5));
    }
  }
  for (const [what, times] of Object.entries(seen))
    expect({ what, isOften: times > 50 }).toEqual({ what, isOften: true });
});

function isReplacedByNewNote(
  { records, things }: PlanningInput,
  after: PlanningInput,
  text: string,
): boolean {
  const [row] = records;
  const before = [...things.open, ...things.closed].find(
    ({ id }) => id === row!["Things UUID"],
  );
  const now = latestRound(after)!;
  return (
    cleanText(String(row!.Goal ?? "")) === text &&
    cleanText(before?.notes ?? "") !== "" &&
    cleanText(String(after.records[0]!.Goal)) === cleanText(now.notes)
  );
}

test("No text is lost: what a Goal or a note held is still in the Goal or in Things after a sync, unless only one side was edited since they were the same", () => {
  for (let seed = 1; seed <= HISTORIES; seed++) {
    const random = seededRandom(seed + 50_000);
    const history = new RoundHistory(random);
    for (let sync = 0; sync < SYNCS; sync++) {
      const { input } = history;
      const after = applyPlan(input, makePlan(input));
      const kept = textsIn(after);
      const isWithSameRound =
        input.records[0]!["Things UUID"] === after.records[0]!["Things UUID"];
      const known = input.lastSynced.flatMap(({ note, goal }) => [note, goal]);
      for (const text of textsIn(input))
        expect({
          seed,
          sync,
          text,
          isKept:
            kept.some((one) => one.includes(text)) ||
            (known.includes(text) &&
              (isWithSameRound || isReplacedByNewNote(input, after, text))),
        }).toEqual({ seed, sync, text, isKept: true });
      history.input = after;
      history.live(Math.floor(random() * 5));
    }
  }
});

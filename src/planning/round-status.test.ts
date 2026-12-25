import { expect, test } from "bun:test";
import {
  closedProject,
  openProject,
  planningInput,
  tableRecord,
} from "../../dev/planning/planning-data.ts";
import type { KnownRound, PlanningInput } from "./input.ts";
import { makePlan } from "./make-plan.ts";
import { readRounds } from "./rounds.ts";

const TITLE = "Clean the attic";
const JANUARY = closedProject("January", TITLE, {
  notes: "Sweep.",
  closedOn: "2026-01-20",
  round: { of: "Template", createdAt: "2026-01-01T06:00:00.000Z" },
});
const FEBRUARY = {
  id: "February",
  title: TITLE,
  reason: "trashed" as const,
  round: { of: "Template", createdAt: "2026-02-01T06:00:00.000Z" },
};

const move = (
  projectId: string,
  before: [string, string],
  status: string,
  end: KnownRound["end"] = null,
): KnownRound => ({
  projectId,
  repeating: "Template",
  recordId: 1,
  end,
  endedAt: end && "2026-01-20",
  move: { before: { projectId: before[0], status: before[1] }, status },
});

function planBack(
  state: "completed" | "canceled",
  Status: string,
  knownRounds: KnownRound[],
) {
  const input: PlanningInput = planningInput({
    closed: [{ ...JANUARY, state }],
    setAside: [FEBRUARY],
    records: [tableRecord(1, TITLE, { "Things UUID": "February", Status })],
    knownRounds,
  });
  const { projects, issues, report } = makePlan(input);
  return { round: projects[0]!.round!, issues, report };
}

test("The end came with the UUID, without a clear answer, and the record has left that round since: the end was written, so a moved card stays", () => {
  const { round, issues } = planBack("completed", "Backlog", [
    move("January", ["December", "On Deck"], "Completed: 2026", "unclear"),
    move("February", ["January", "Backlog"], "Backlog"),
  ]);
  expect(issues).toEqual([]);
  expect(round).toMatchObject({ isBack: true, status: "Backlog" });
});

test("The deleted round had an end that never arrived: the record gets back the Status from before that round, and its canceled project isn't reported as active", () => {
  const { round, report } = planBack("canceled", "On Deck", [
    move("February", ["January", "Canceled"], "On Deck"),
    move("February", ["February", "On Deck"], "Completed: 2026", "unclear"),
  ]);
  expect(round).toMatchObject({ isBack: true, status: "Canceled" });
  expect(report.goneProjects).toEqual([]);
});

test("The Status from before the deleted round is no longer an option: the Status stays", () => {
  const { round } = planBack("canceled", "On Deck", [
    move("February", ["January", "Completed: 1999"], "On Deck"),
  ]);
  expect(round).toMatchObject({ isBack: true, status: "On Deck" });
});

test("The last sync left different words in the note and the Goal: the Goal was never in Things, so it is merged", () => {
  const { round } = FEBRUARY;
  const { issues } = makePlan(
    planningInput({
      open: [openProject("February", TITLE, { notes: "Mop.", round })],
      closed: [JANUARY],
      records: [
        tableRecord(1, TITLE, { "Things UUID": "January", Goal: "Dust." }),
      ],
      lastSynced: [
        { projectId: "January", recordId: 1, note: "Sweep.", goal: "Dust." },
      ],
    }),
  );
  expect(issues).toMatchObject([{ kind: "notes_merged", goal: "Dust." }]);
});

test("The deleted project was a round of another repeating project: the record doesn't go back", () => {
  const input = planningInput({
    open: [
      openProject("Other", TITLE, {
        round: { of: "OtherTemplate", createdAt: "2026-01-15T06:00:00.000Z" },
      }),
    ],
    setAside: [FEBRUARY],
    records: [tableRecord(1, TITLE, { "Things UUID": "February" })],
  });
  const { issues, projects } = makePlan(input);
  const { rounds } = readRounds({
    things: input.things,
    ignored: input.ignored,
  });
  const current = rounds.find("Other")!;
  expect(issues).toMatchObject([{ kind: "uuid_conflict" }]);
  expect(projects.some(({ round }) => round?.isBack)).toBeFalse();
  expect(rounds.goBack(current, "February", 1, "On Deck")).toBeNull();
});

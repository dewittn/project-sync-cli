import type { PlanningInput } from "../../src/planning/input.ts";
import type { ClosedProject, OpenProject } from "../../src/things/projects.ts";
import type { Random } from "./generate.ts";
import { openProject, planningInput, tableRecord } from "./planning-data.ts";

export const REPEATING = "Template";
const DAY_MS = 86_400_000;
const START = Date.parse("2025-10-01T06:00:00Z");
const HOUR_IN_DAYS = 1 / 24;
const CARDS = [
  "Backlog",
  "On Deck",
  "2) Stones",
  "On Hold",
  "Canceled",
  "Completed: 2026",
];
const NOTES = ["", "Sweep the hall.", "Wash the windows.\nAll nine."];

export class RoundHistory {
  input: PlanningInput;
  readonly #random: Random;
  readonly #ownTexts: boolean;
  #day = 0;
  #rounds = 0;
  #texts = 0;

  constructor(random: Random, ownTexts = true) {
    this.#random = random;
    this.#ownTexts = ownTexts;
    this.input = planningInput({
      setAside: [
        { id: REPEATING, title: "Clean the attic", reason: "repeating" },
      ],
    });
    this.begin();
    const [first] = this.input.things.open;
    this.input.records = [
      tableRecord(1, first!.title, {
        "Things UUID": first!.id,
        Goal: first!.notes,
      }),
    ];
  }

  get #now(): string {
    return new Date(START + this.#day * DAY_MS).toISOString();
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.#random() * items.length)]!;
  }

  #newText(): string {
    this.#texts++;
    return this.#ownTexts
      ? this.pick(["", `Text ${this.#texts}.`, `Text ${this.#texts}.`])
      : NOTES[1]!;
  }

  begin(): void {
    this.#day++;
    this.#rounds++;
    this.input.things.open.push(
      openProject(`Round${this.#rounds}`, "Clean the attic", {
        notes: this.#newText(),
        round: { of: REPEATING, createdAt: this.#now },
      }),
    );
  }

  close(state: ClosedProject["state"]): void {
    const { things } = this.input;
    const round = this.pick(things.open);
    if (!round) return;
    this.#day += this.pick([1, HOUR_IN_DAYS]);
    things.open = things.open.filter((one) => one !== round);
    things.closed.push({
      ...round,
      round: { ...round.round!, closedAt: this.#now },
      state,
      closedOn: this.#now.slice(0, "yyyy-mm-dd".length),
    });
  }

  reopen(): void {
    const { things } = this.input;
    const closed = this.pick(things.closed);
    if (!closed) return;
    const { state: _state, closedOn: _closedOn, ...round } = closed;
    things.closed = things.closed.filter((one) => one !== closed);
    const { of, createdAt } = round.round!;
    things.open.push({ ...round, round: { of, createdAt } });
  }

  trash(isLatest = false): void {
    const { things } = this.input;
    const round = isLatest
      ? latestRound(this.input)
      : this.pick<OpenProject>([...things.open, ...things.closed]);
    if (!round || things.open.length + things.closed.length < 2) return;
    things.open = things.open.filter((one) => one !== round);
    things.closed = things.closed.filter((one) => one !== round);
    const { id, title } = round;
    things.setAside.push({ id, title, reason: "trashed", round: round.round });
  }

  emptyTrash(): void {
    const { things } = this.input;
    things.setAside = things.setAside.filter(
      ({ reason }) => reason === "repeating",
    );
  }

  editNote(): void {
    const round = this.pick(this.input.things.open);
    if (round) round.notes = this.#newText();
  }

  editGoal(): void {
    this.input.records[0]!.Goal = this.#newText();
  }

  moveCard(): void {
    this.input.records[0]!.Status = this.pick(CARDS);
  }

  live(steps: number): void {
    const events: [number, () => void][] = [
      [5, () => this.begin()],
      [4, () => this.close("completed")],
      [1, () => this.close("canceled")],
      [2, () => this.reopen()],
      [1, () => this.trash()],
      [2, () => this.trash(true)],
      [1, () => this.emptyTrash()],
      [2, () => this.editNote()],
      [2, () => this.editGoal()],
      [2, () => this.moveCard()],
    ];
    const bag = events.flatMap(([times, event]) =>
      Array.from({ length: times }, () => event),
    );
    for (let step = 0; step < steps; step++) this.pick(bag)();
  }
}

export function latestRound({
  things,
}: PlanningInput): OpenProject | ClosedProject | undefined {
  return [...things.open, ...things.closed]
    .filter(({ round }) => round)
    .toSorted((a, b) => (a.round!.createdAt < b.round!.createdAt ? -1 : 1))
    .at(-1);
}

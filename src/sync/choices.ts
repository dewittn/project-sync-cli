import type {
  FieldChange,
  ProjectRef,
  Property,
  RecordId,
  RecordRef,
  Resolution,
} from "../planning/plan.ts";
import type { Facts } from "./issue-ids.ts";
import type { JournalEntry, TakeStamp } from "./journal.ts";
import type { JsonLines } from "./json-lines.ts";
import type { OwnerLines } from "./owner-lines.ts";
import type { AlsoChanged, Change, SyncIssue, Values } from "./result.ts";
import type { FoundProject } from "./tasks.ts";

export type Chooser = "agent" | "person";
export type ChoiceResolution = Resolution | "none of them";

export type Choice = {
  issueId: string;
  issue: { key: string; kind: SyncIssue["kind"] };
  by: Chooser;
  resolution: ChoiceResolution;
  reason: string | null;
  question: string | null;
  text: string | null;
  project: ProjectRef | null;
  record: RecordRef | null;
  before: { project: FoundProject | null; record: Values | null };
  clears: { record: RecordRef; old: Values }[];
  passedOver: RecordRef[];
  ignores: { projects: string[]; records: RecordId[] };
  proposal: FieldChange | null;
  missing: string[];
  facts: Facts;
  syncsStatus: boolean;
  ownerLines: OwnerLines;
  isPicked?: true;
  stopsIgnoring?: true;
  onlyProperty?: Property;
  isTrial?: true;
};

export type WrittenPart = Pick<
  Change,
  "side" | "action" | "projectId" | "recordId" | "title"
> & { fields: string[] };

export type WrittenParts = {
  written: WrittenPart[];
  found: WrittenPart[];
  unclear: WrittenPart[];
};

export type ChoiceEnd = WrittenParts & {
  outcome: "done" | "failed" | "dropped";
  why: string | null;
  cleared: RecordRef[];
  alsoChanged: AlsoChanged[];
  leftOut?: Change[];
};

type Stamp = ReturnType<TakeStamp>;

export type ChoiceEntry = Stamp &
  (
    | ({ event: "chosen"; id: string; table: string } & Choice)
    | ({ event: "choice ended"; choiceId: string } & ChoiceEnd)
  );

export type StoredChoice = Stamp & { id: string; choice: Choice };
export type EndedChoice = StoredChoice & {
  end: (ChoiceEnd & Stamp) | undefined;
};

export class Choices {
  readonly #lines: JsonLines<JournalEntry>;
  readonly #table: string;

  constructor(lines: JsonLines<JournalEntry>, table: string) {
    this.#lines = lines;
    this.#table = table;
  }

  all(): EndedChoice[] {
    const choices = new Map<string, EndedChoice>();
    for (const entry of this.#lines.entries) {
      if (entry.event === "chosen" && entry.table === this.#table) {
        const {
          event: _event,
          id,
          runId,
          time,
          table: _table,
          ...rest
        } = entry;
        choices.set(id, { id, runId, time, choice: rest, end: undefined });
      }
      if (entry.event !== "choice ended") continue;
      const { event: _event, choiceId, ...end } = entry;
      const ended = choices.get(choiceId);
      if (ended) ended.end = end;
    }
    return [...choices.values()];
  }

  open(): StoredChoice[] {
    return this.all().filter(({ end }) => !end);
  }

  lastAbout(issueId: string): EndedChoice | undefined {
    return this.all().findLast(({ choice }) => choice.issueId === issueId);
  }

  hasFailed(issueId: string): boolean {
    return this.all().some(
      ({ choice, end }) =>
        choice.issueId === issueId && end?.outcome === "failed",
    );
  }

  async save(choice: Choice, stamp: TakeStamp): Promise<StoredChoice> {
    const { runId, time } = stamp();
    const id = `${runId}-choice`;
    await this.#lines.append({
      event: "chosen",
      id,
      runId,
      time,
      table: this.#table,
      ...choice,
    });
    return { id, runId, time, choice };
  }

  async end(id: string, end: ChoiceEnd, stamp: TakeStamp): Promise<void> {
    await this.#lines.append({
      event: "choice ended",
      choiceId: id,
      ...stamp(),
      ...end,
    });
  }
}

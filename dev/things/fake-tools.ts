import { applyChanges, type Change, toChanges } from "./fake-changes.ts";
import { invalid, RefusedCall } from "./fake-refusal.ts";
import type { FakeThingsData, Faults } from "./fake-data.ts";
import type { ThingsItem } from "../../src/things/items.ts";

type Args = Record<string, unknown>;
type Query = {
  types: string[];
  status: string[] | undefined;
  ids: string[] | undefined;
};
type FindResult = { items: ThingsItem[]; nextCursor?: string };

const ITEM_TYPES = ["to-do", "project", "heading", "area", "tag"];
const STATUSES = ["open", "completed", "canceled"];
const FILTERS = ["cursor", "ids", "status", "types"];
const REAL_ONLY_FILTERS = [
  "archived",
  "checklistItems",
  "completion-date",
  "creation-date",
  "deadline",
  "modification-date",
  "notes",
  "parent",
  "tags",
  "title",
  "when",
];

export class FakeTools {
  #data: FakeThingsData;
  #shownItems: ThingsItem[];
  #staleReadsLeft = 0;
  #pageSize: number;
  #save: (data: FakeThingsData) => Promise<void>;
  #cursors = new Map<string, { query: Query; offset: number }>();

  constructor(
    data: FakeThingsData,
    pageSize: number,
    save: (data: FakeThingsData) => Promise<void>,
  ) {
    this.#data = data;
    this.#shownItems = data.items;
    this.#pageSize = pageSize;
    this.#save = save;
  }

  findItems(args: Args): FindResult {
    refuseUnknownFilters(args);
    const query = toQuery(args);
    if (this.#staleReadsLeft-- <= 0) this.#shownItems = this.#data.items;
    if (args.cursor === undefined) return this.#page(query, 0);
    const position = this.#cursors.get(String(args.cursor));
    const isSameCall =
      position &&
      (Object.keys(args).length === 1 || Bun.deepEquals(position.query, query));
    if (!isSameCall) {
      throw new RefusedCall(
        "The cursor is invalid or has expired. Call again without a cursor to start over.",
      );
    }
    return this.#page(position.query, position.offset);
  }

  async createOrUpdateItems(args: Args): Promise<Args> {
    const { faults = {} } = this.#data;
    const changes = withFaults(toChanges(args), faults);
    const items = structuredClone(this.#data.items);
    const { changed, assignedIDs } = applyChanges(items, changes);
    changed.forEach(({ attributes }) =>
      Object.assign(attributes, faults.overrides),
    );
    if (args.dryRun) return { dryRun: true, items: changed };
    this.#data = { ...this.#data, items };
    this.#staleReadsLeft = faults.staleReads ?? 0;
    await this.#save(this.#data);
    const extra = items.filter(({ id }) => faults.extraIds?.includes(id));
    const hasOwnIds = Object.keys(assignedIDs).length > 0;
    return {
      items: this.#inOrder([...extra, ...changed]),
      ...(hasOwnIds ? { assignedIDs } : {}),
      ...(isAnswerOn(faults, changes[0]!) ? faults.answer : {}),
    };
  }

  #inOrder(items: ThingsItem[]): ThingsItem[] {
    return this.#data.faults?.reversesItems ? items.toReversed() : items;
  }

  #page(query: Query, offset: number): FindResult {
    const matches = this.#inOrder(
      this.#shownItems.filter((item) => isMatch(item, query)),
    );
    const end = offset + this.#pageSize;
    const items = matches.slice(offset, end);
    if (end >= matches.length) return { items };
    const nextCursor = crypto.randomUUID();
    this.#cursors.set(nextCursor, { query, offset: end });
    return { items, nextCursor };
  }
}

function isAnswerOn(
  { answersOn }: Faults,
  { operation, attributes }: Change,
): boolean {
  if (answersOn === undefined || operation === answersOn) return true;
  return operation === "update" && answersOn in attributes;
}

function withFaults(
  changes: Change[],
  { ignoredFields = [], trimsNotes, joinsParagraphs }: Faults,
): Change[] {
  return changes.map((change) => {
    const attributes = Object.fromEntries(
      Object.entries(change.attributes)
        .filter(([name]) => !ignoredFields.includes(name))
        .map(([name, value]) => [
          name,
          name === "notes" && typeof value === "string"
            ? savedNotes(value)
            : value,
        ]),
    );
    return { ...change, attributes };
  });

  function savedNotes(notes: string): string {
    const joined = joinsParagraphs ? notes.replaceAll("\n\n", "\n") : notes;
    return trimsNotes ? joined.trim() : joined;
  }
}

function refuseUnknownFilters(args: Args): void {
  for (const name of Object.keys(args)) {
    if (REAL_ONLY_FILTERS.includes(name))
      throw invalid(`the fake server does not support the filter "${name}".`);
    if (!FILTERS.includes(name))
      throw invalid(
        `"${name}" isn't allowed (allowed: ${FILTERS.join(", ")}).`,
      );
  }
}

function toQuery(args: Args): Query {
  return {
    types: listArgument(args, "types", ITEM_TYPES) ?? ITEM_TYPES,
    status: listArgument(args, "status", STATUSES),
    ids: listArgument(args, "ids"),
  };
}

function listArgument(
  args: Args,
  name: string,
  allowed?: string[],
): string[] | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw invalid(`"${name}" must be an array.`);
  if (value.length === 0) throw invalid(`"${name}" must have at least 1 item.`);
  const wrong = value.findIndex((entry) =>
    allowed ? !allowed.includes(entry) : typeof entry !== "string",
  );
  if (wrong === -1) return value;
  if (!allowed) throw invalid(`"${name}[${wrong}]" must be a string.`);
  throw invalid(
    `"${name}[${wrong}]" must be one of ${allowed.map((entry) => `"${entry}"`).join(", ")}.`,
  );
}

function isMatch(item: ThingsItem, { types, status, ids }: Query): boolean {
  if (!types.includes(item.type)) return false;
  if (ids && !ids.includes(item.id)) return false;
  if (item.type !== "project") return status === undefined;
  return (status ?? ["open"]).includes(statusOf(item));
}

function statusOf({ attributes }: ThingsItem): string {
  if (attributes.completed) return "completed";
  return attributes.canceled ? "canceled" : "open";
}

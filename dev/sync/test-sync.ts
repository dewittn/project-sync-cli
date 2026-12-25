import {
  answerChoice,
  answerSync,
  startAnswer,
} from "../../src/agent/answer.ts";
import { CHOICE_OPTIONS } from "../../src/agent/check-choice.ts";
import {
  type Reply,
  renderReply,
  type ReplyFormat,
} from "../../src/agent/render-reply.ts";
import { buildReport } from "../../src/agent/report-view.ts";
import { readArguments } from "../../src/commands/arguments.ts";
import { NocoDb } from "../../src/nocodb/nocodb.ts";
import { Table, type TableRecord } from "../../src/nocodb/table.ts";
import { Token } from "../../src/nocodb/token.ts";
import type { FieldMappings } from "../../src/settings/config.ts";
import {
  DEFAULT_MAX_NEW_THINGS_PROJECTS,
  DEFAULT_NEW_ROUND_STATUS,
  DEFAULT_SIMILARITY_THRESHOLD,
} from "../../src/settings/settings.ts";
import type { Chooser } from "../../src/sync/choices.ts";
import { editDecisions } from "../../src/sync/decisions-edit.ts";
import {
  type Decisions,
  EMPTY_DECISIONS_FILE,
  parseDecisions,
} from "../../src/sync/decisions.ts";
import { planSync, runSync } from "../../src/sync/engine.ts";
import type { SyncParts } from "../../src/sync/pass.ts";
import type { JournalEntry } from "../../src/sync/journal.ts";
import type { SyncResult } from "../../src/sync/result.ts";
import { RunRecords, type RunScope } from "../../src/sync/run-records.ts";
import { inTrial, type RecordFile } from "../../src/home/files.ts";
import { TRIAL_TABLE } from "../../src/trial.ts";
import type { FieldDefinition } from "../definitions/definitions.ts";
import {
  type Gate,
  openTestNocoDb,
  type TestNocoDb,
} from "../nocodb/test-nocodb.ts";
import { FIELD_MAPPINGS, STATUSES } from "../planning/planning-data.ts";
import { AREAS } from "../scenarios/scenarios.ts";
import type { FakeThingsData, Faults } from "../things/fake-data.ts";
import type { ThingsItem } from "../../src/things/items.ts";
import { KillSwitch } from "./kill-switch.ts";
import { memoryHome, type SavedFiles } from "./memory-home.ts";
import { type MemoryThings, openMemoryThings } from "./memory-things.ts";

export const SYNC_FIELDS: FieldDefinition[] = [
  { title: "Project Name", type: "SingleLineText", isDisplayValue: true },
  { title: "Goal", type: "LongText" },
  {
    title: "Area",
    type: "MultiSelect",
    options: [
      { title: "Personal" },
      { title: "Authoring" },
      { title: "Workshop" },
    ],
  },
  {
    title: "Status",
    type: "SingleSelect",
    options: STATUSES.map((title) => ({ title })),
  },
  { title: "Things UUID", type: "SingleLineText" },
];

const WITH_EVERY_FIELD = project("Every", "Restring a zither", {
  notes: "Lime wood.",
  area: "Personal",
  tags: ["Outdoors"],
  trashed: true,
});

const DECISIONS = "decisions.md";
const POINT_AFTER_THE_CHOICE = 4;
const WHOLE: RunScope = { onlyProject: null, syncsStatus: true };

type WorldOptions = {
  records?: object[];
  things?: (data: FakeThingsData) => void;
  projects?: ThingsItem[];
  faults?: Faults;
  decisions?: string;
  fieldMappings?: FieldMappings;
  maxNewThingsProjects?: number;
  isTrial?: boolean;
  tableName?: string;
  after?: World;
};

type SyncOptions = Partial<RunScope> & { kill?: KillSwitch };

export class World {
  readonly nocodb: TestNocoDb;
  readonly things: MemoryThings;
  readonly files: SavedFiles;
  readonly isTrial: boolean;
  readonly fieldMappings: FieldMappings;
  readonly maxNewThingsProjects: number;
  format: ReplyFormat = "markdown";
  readonly replies: Reply[] = [];
  #decisions = "";
  interfere: Gate = async () => {};
  now = () => new Date();
  newRoundStatus = DEFAULT_NEW_ROUND_STATUS;
  breakShowing = false;

  private constructor(
    nocodb: TestNocoDb,
    things: MemoryThings,
    options: WorldOptions,
  ) {
    this.nocodb = nocodb;
    this.things = things;
    this.files = options.after?.files ?? new Map();
    this.isTrial = options.isTrial ?? false;
    this.decisions = options.decisions ?? "";
    this.fieldMappings = options.fieldMappings ?? FIELD_MAPPINGS;
    this.maxNewThingsProjects =
      options.maxNewThingsProjects ?? DEFAULT_MAX_NEW_THINGS_PROJECTS;
  }

  static async open(options: WorldOptions = {}): Promise<World> {
    const { projects, things, faults, after, isTrial, records = [] } = options;
    const { tableName = isTrial ? TRIAL_TABLE : undefined } = options;
    const nocodb = await openTestNocoDb(records, SYNC_FIELDS, tableName);
    if (after) return new World(nocodb, after.things, options);
    const memory = openMemoryThings((data) => {
      fillThings(data, projects);
      things?.(data);
    }, faults);
    return new World(nocodb, memory, options);
  }

  get decisions(): string {
    return this.#decisions;
  }

  set decisions(added: string) {
    this.#decisions = `${EMPTY_DECISIONS_FILE}\n${added}`;
  }

  setDecisions(text: string): void {
    this.#decisions = text;
  }

  async parts(kill = new KillSwitch()): Promise<SyncParts> {
    this.nocodb.gate = async (stage, request) => {
      if (request.method === "GET") await kill.live();
      else await kill.pass(`${stage} a write to NocoDB`);
      return this.interfere(stage, request);
    };
    const { address, token, tableId } = this.nocodb;
    const { isTrial } = this;
    return {
      things: this.things.source(kill, isTrial),
      table: await Table.open(
        new NocoDb(address, new Token(token)),
        tableId,
        isTrial ? { writesOnlyTo: TRIAL_TABLE } : {},
      ),
      records: await RunRecords.open(
        memoryHome(this.files, kill),
        { table: tableId, isTrial },
        () => this.now(),
      ),
      decisions: this.readDecisions(),
      editDecisions: async (lines) => {
        const text = editDecisions(this.#decisions, lines, DECISIONS);
        if (text === this.#decisions) return this.readDecisions();
        await kill.pass("before a change of the decisions file");
        this.#decisions = text;
        await kill.pass("after a change of the decisions file");
        return this.readDecisions();
      },
      fieldMappings: this.fieldMappings,
      limits: {
        similarityThreshold: DEFAULT_SIMILARITY_THRESHOLD,
        maxNewThingsProjects: this.maxNewThingsProjects,
      },
      newRoundStatus: this.newRoundStatus,
    };
  }

  async sync({ kill, ...scope }: SyncOptions = {}): Promise<SyncResult> {
    const parts = await this.parts(kill);
    const run = await parts.records.startRun({ ...WHOLE, ...scope });
    return runSync(parts, { ...WHOLE, ...scope }, run);
  }

  readDecisions(): Decisions {
    return parseDecisions(this.#decisions, DECISIONS);
  }

  async syncAsAgent({ kill, ...scope }: SyncOptions = {}): Promise<string> {
    const parts = await this.parts(kill);
    const run = await parts.records.startRun({ ...WHOLE, ...scope });
    await answerSync(parts, { ...WHOLE, ...scope }, run, {
      readDecisions: async () => this.readDecisions(),
      show: this.#show,
    });
    return renderReply(this.replies.at(-1)!, this.format);
  }

  async resolve(
    args: string[],
    { kill, by = "agent" }: { kill?: KillSwitch; by?: Chooser } = {},
  ): Promise<string> {
    const parts = await this.parts(kill);
    const run = await startAnswer(parts.records);
    const { positionals, problem, values } = readArguments(args, {
      ...CHOICE_OPTIONS,
      agent: { type: "boolean" },
    });
    const [issueId] = positionals;
    const token = new Token(this.nocodb.token);
    const isSecret = (text: string) => token.hasPieceIn(text, 8);
    await answerChoice(
      parts,
      run,
      { issueId, by, values, problem, isSecret },
      this.#show,
    );
    return renderReply(this.replies.at(-1)!, this.format);
  }

  async report(): Promise<string> {
    const { records } = await this.parts();
    return renderReply({ report: buildReport(records) }, this.format);
  }

  async killAfterChoosing(
    args: string[],
    by: Chooser = "agent",
  ): Promise<void> {
    const kill = new KillSwitch(POINT_AFTER_THE_CHOICE);
    await Promise.race([this.resolve(args, { kill, by }), kill.killed.promise]);
    const { event } = this.journal().at(-1)!;
    if (event !== "chosen") throw new Error(`The last entry is ${event}.`);
  }

  async killAtRequest(
    when: "before" | "after",
    wanted: string,
    args: string[],
  ): Promise<void> {
    const { interfere } = this;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.interfere = async (stage, { method }) => {
      if (stage !== when || method !== wanted) return undefined;
      resolve();
      return new Promise(() => {});
    };
    await Promise.race([this.resolve(args), promise]);
    this.interfere = interfere;
  }

  readonly #show = async (reply: Reply): Promise<boolean> => {
    if (this.breakShowing) throw new Error("Not printed.");
    this.replies.push(reply);
    return true;
  };

  async plan(scope: Partial<RunScope> = {}): Promise<SyncResult> {
    return planSync(await this.parts(), { ...WHOLE, ...scope });
  }

  async killAt(point: number, scope: Partial<RunScope> = {}): Promise<string> {
    const kill = new KillSwitch(point);
    const ended = await Promise.race([
      this.sync({ ...scope, kill }),
      kill.killed.promise,
    ]);
    if (ended !== "killed") throw new Error(`The run has no point ${point}.`);
    return kill.passed.at(-1)!;
  }

  async rows(): Promise<TableRecord[]> {
    return (await this.parts()).table.readAll();
  }

  async row(title: string): Promise<TableRecord | undefined> {
    return (await this.rows()).find((one) => one["Project Name"] === title);
  }

  async patch(id: unknown, values: object): Promise<void> {
    await this.#send("PATCH", [{ Id: id, ...values }]);
  }

  async insert(values: object): Promise<void> {
    await this.#send("POST", values);
  }

  async remove(id: unknown): Promise<void> {
    await this.#send("DELETE", [{ Id: id }]);
  }

  journal(): JournalEntry[] {
    return this.lines("journal.jsonl") as JournalEntry[];
  }

  lines(name: RecordFile): object[] {
    return (this.files.get(this.isTrial ? inTrial(name) : name) ?? "")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as object);
  }

  writes(): number {
    const { seen } = this.nocodb;
    const sent = seen.filter(({ method }) => method !== "GET").length;
    return sent + this.things.writes.length;
  }

  async #send(method: string, body: object): Promise<void> {
    this.nocodb.gate = async () => {};
    const { address, tableId, token } = this.nocodb;
    const response = await fetch(
      `${address}/api/v2/tables/${tableId}/records`,
      {
        method,
        headers: { "content-type": "application/json", "xc-token": token },
        body: JSON.stringify(body),
        proxy: false,
      },
    );
    if (!response.ok) throw new Error(await response.text());
  }
}

export function fillThings(
  data: FakeThingsData,
  projects?: ThingsItem[],
): void {
  if (projects)
    data.items = [
      ...data.items.filter(({ type }) => type !== "project"),
      WITH_EVERY_FIELD,
      ...structuredClone(projects),
    ];
  const known = data.items.map(({ attributes }) => attributes.title);
  data.items.push(
    ...STATUSES.filter((status) => !known.includes(status)).map(
      (title, index) => ({
        type: "tag",
        id: `TagExtra${index + 1}`.padEnd(22, "x"),
        attributes: { title },
      }),
    ),
  );
}

export async function withWorld(
  options: WorldOptions,
  work: (world: World) => Promise<void>,
): Promise<void> {
  const world = await World.open(options);
  try {
    await work(world);
  } finally {
    await world.nocodb.close();
  }
}

export function project(
  id: string,
  title: string,
  attributes: Record<string, unknown> & { area?: keyof typeof AREAS } = {},
): ThingsItem {
  const { area, ...rest } = attributes;
  return {
    type: "project",
    id: id.padEnd(22, "x"),
    attributes: {
      title,
      when: "anytime",
      "creation-date": "2026-01-05T08:00:00Z",
      ...(area ? { "area-id": AREAS[area] } : {}),
      ...rest,
    },
  };
}

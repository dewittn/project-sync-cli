import { NocoDb } from "../../src/nocodb/nocodb.ts";
import { Table, type TableRecord } from "../../src/nocodb/table.ts";
import { Token } from "../../src/nocodb/token.ts";
import type { FieldMappings } from "../../src/settings/config.ts";
import {
  DEFAULT_MAX_NEW_THINGS_PROJECTS,
  DEFAULT_SIMILARITY_THRESHOLD,
} from "../../src/settings/settings.ts";
import {
  EMPTY_DECISIONS_FILE,
  parseDecisions,
} from "../../src/sync/decisions.ts";
import { planSync, runSync, type SyncParts } from "../../src/sync/engine.ts";
import type { JournalEntry } from "../../src/sync/journal.ts";
import type { SyncResult } from "../../src/sync/result.ts";
import { RunRecords, type RunScope } from "../../src/sync/run-records.ts";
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

const WHOLE: RunScope = { onlyProject: null, syncsStatus: true };

type WorldOptions = {
  records?: object[];
  things?: (data: FakeThingsData) => void;
  projects?: ThingsItem[];
  faults?: Faults;
  decisions?: string;
  fieldMappings?: FieldMappings;
  maxNewThingsProjects?: number;
};

type SyncOptions = Partial<RunScope> & { kill?: KillSwitch };

export class World {
  readonly nocodb: TestNocoDb;
  readonly things: MemoryThings;
  readonly files: SavedFiles = new Map();
  readonly fieldMappings: FieldMappings;
  readonly maxNewThingsProjects: number;
  decisions: string;
  interfere: Gate = async () => {};

  private constructor(
    nocodb: TestNocoDb,
    things: MemoryThings,
    options: WorldOptions,
  ) {
    this.nocodb = nocodb;
    this.things = things;
    this.decisions = options.decisions ?? "";
    this.fieldMappings = options.fieldMappings ?? FIELD_MAPPINGS;
    this.maxNewThingsProjects =
      options.maxNewThingsProjects ?? DEFAULT_MAX_NEW_THINGS_PROJECTS;
  }

  static async open(options: WorldOptions = {}): Promise<World> {
    const { projects, things, faults } = options;
    const nocodb = await openTestNocoDb(options.records ?? [], SYNC_FIELDS);
    const memory = openMemoryThings((data) => {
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
      things?.(data);
    }, faults);
    return new World(nocodb, memory, options);
  }

  async parts(kill = new KillSwitch()): Promise<SyncParts> {
    this.nocodb.gate = async (stage, request) => {
      if (request.method === "GET") await kill.live();
      else await kill.pass(`${stage} a write to NocoDB`);
      return this.interfere(stage, request);
    };
    const { address, token, tableId } = this.nocodb;
    return {
      things: this.things.source(kill),
      table: await Table.open(new NocoDb(address, new Token(token)), tableId),
      records: await RunRecords.open(memoryHome(this.files, kill), tableId),
      decisions: parseDecisions(
        `${EMPTY_DECISIONS_FILE}\n${this.decisions}`,
        "decisions.md",
      ),
      fieldMappings: this.fieldMappings,
      limits: {
        similarityThreshold: DEFAULT_SIMILARITY_THRESHOLD,
        maxNewThingsProjects: this.maxNewThingsProjects,
      },
    };
  }

  async sync({ kill, ...scope }: SyncOptions = {}): Promise<SyncResult> {
    const parts = await this.parts(kill);
    const run = await parts.records.startRun({ ...WHOLE, ...scope });
    return runSync(parts, { ...WHOLE, ...scope }, run);
  }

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

  lines(name: Parameters<SavedFiles["get"]>[0]): object[] {
    return (this.files.get(name) ?? "")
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

import { checkCall } from "../../src/things/allowed-calls.ts";
import { RefusedError, ThingsError } from "../../src/things/errors.ts";
import type { ThingsItem } from "../../src/things/items.ts";
import type { ToolCaller } from "../../src/things/mcp-session.ts";
import { ProjectWriter } from "../../src/things/project-writer.ts";
import {
  readCreatedSince,
  readProjects,
} from "../../src/things/read-projects.ts";
import type { ThingsSource } from "../../src/things/things.ts";
import type { JsonObject } from "../../src/things/values.ts";
import {
  buildFakeThingsData,
  type FakeThingsData,
  type Faults,
} from "../things/fake-data.ts";
import { RefusedCall } from "../things/fake-refusal.ts";
import { FakeTools } from "../things/fake-tools.ts";
import type { KillSwitch } from "./kill-switch.ts";

const PAGE_SIZE = 50;
const SHORT_DELAYS_MS = [0, 1];

export type MemoryThings = {
  readonly items: ThingsItem[];
  readonly writes: JsonObject[];
  ignored: string | null;
  breakOn: (args: JsonObject) => string | undefined;
  project: (title: string) => ThingsItem | undefined;
  change: (args: JsonObject) => Promise<void>;
  source: (kill: KillSwitch, isTrial?: boolean) => ThingsSource;
};

export function openMemoryThings(
  change: (data: FakeThingsData) => void,
  faults?: Faults,
): MemoryThings {
  let data = { ...buildFakeThingsData(), faults };
  change(data);
  const tools = new FakeTools(data, PAGE_SIZE, async (saved) => {
    data = { ...saved, faults };
  });
  const writes: JsonObject[] = [];
  const memory: MemoryThings = {
    get items() {
      return data.items;
    },
    writes,
    ignored: null,
    breakOn: () => undefined,
    project: (title) =>
      data.items.find(
        ({ type, attributes }) =>
          type === "project" && attributes.title === title,
      ),
    change: async (args) => void (await tools.createOrUpdateItems(args)),
    source: (kill, isTrial = false) => toSource(callerFor(kill), isTrial),
  };
  return memory;

  function callerFor(kill: KillSwitch): ToolCaller {
    return {
      async callTool(name, args) {
        checkCall(name, args);
        await kill.live();
        if (name === "FindItems") return structuredClone(tools.findItems(args));
        await kill.pass("before a write to Things");
        writes.push(args);
        const answer = await write(without(memory.ignored, args));
        await kill.pass("after a write to Things");
        const broken = memory.breakOn(args);
        if (broken) throw new ThingsError(broken);
        return structuredClone(answer);
      },
    };
  }

  async function write(args: JsonObject): Promise<JsonObject> {
    try {
      return await tools.createOrUpdateItems(args);
    } catch (error) {
      if (error instanceof RefusedCall) throw new RefusedError(error.message);
      throw error;
    }
  }
}

function without(ignored: string | null, args: JsonObject): JsonObject {
  if (ignored === null) return args;
  const items = args.items as { attributes: JsonObject }[];
  return {
    items: items.map((item) => {
      const kept = Object.entries(item.attributes).filter(
        ([name]) => name !== ignored,
      );
      return { ...item, attributes: Object.fromEntries(kept) };
    }),
  };
}

function toSource(caller: ToolCaller, isTrial: boolean): ThingsSource {
  const writer = new ProjectWriter(caller, {
    isTrial,
    retryDelaysMs: SHORT_DELAYS_MS,
  });
  return {
    readProjects: () => readProjects(caller),
    readCreatedSince: (start) => readCreatedSince(caller, start),
    setStatusTag: (...args) => writer.setStatusTag(...args),
    writeNote: (...args) => writer.writeNote(...args),
    createProject: (...args) => writer.createProject(...args),
  };
}

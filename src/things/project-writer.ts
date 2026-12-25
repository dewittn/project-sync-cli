import type { Written } from "../nocodb/request-error.ts";
import { NEW_PROJECT_ID } from "./allowed-calls.ts";
import { NotSentError, ThingsError, WriteFailure } from "./errors.ts";
import type { ToolCaller } from "./mcp-session.ts";
import { normalizeTitle } from "../planning/texts.ts";
import type { ProjectItem } from "./project-item.ts";
import type { OpenProject } from "./projects.ts";
import { readAreas, readProject, readTitles } from "./read-projects.ts";
import { haveSameTags, withStatusTag } from "./status-tags.ts";
import { isObject, isText, type JsonObject } from "./values.ts";

const RETRY_DELAYS_MS = [0, 200, 500, 1_000, 2_000, 4_000];
const NOT_WRITABLE: Partial<Record<ProjectItem["state"], string>> = {
  trashed: "the project is in the Trash",
  repeating: "the project repeats",
  completed: "the project is completed",
  canceled: "the project is canceled",
};

export type NewProject = {
  title: string;
  notes: string;
  area: string | null;
  list: "anytime" | "someday";
  status: string | null;
};

export type BeforeWrite<T> = (old: T, next: T) => Promise<void>;

export type CreationSteps = {
  beforeWrite?: () => Promise<void>;
  onCreated?: (id: string) => Promise<void> | void;
};

export type WriteResult =
  | {
      ok: true;
      id: string;
      alsoChanged: string[];
      notes?: string;
      shownAfterMs?: number;
    }
  | { ok: false; failure: WriteFailure; notes?: string };

type WriterOptions = { isTrial: boolean; retryDelaysMs?: readonly number[] };
type Subject = { what: string; title: string; id?: string };
type Problem = { reason: string; written: Written };
type FindProblem = (found: ProjectItem) => Problem | undefined;
type Sent = {
  sentAt: number;
  answer?: JsonObject;
  unclear?: string;
  alsoChanged: string[];
};

class FailedWriteError extends Error {
  readonly written: Written;
  readonly id: string | undefined;
  readonly notes: string | undefined;

  constructor({ reason, written }: Problem, id?: string, notes?: string) {
    super(reason);
    this.written = written;
    this.id = id;
    this.notes = notes;
  }
}

export class ProjectWriter {
  readonly #session: ToolCaller;
  readonly #isTrial: boolean;
  readonly #retryDelaysMs: readonly number[];

  constructor(
    session: ToolCaller,
    { isTrial, retryDelaysMs = RETRY_DELAYS_MS }: WriterOptions,
  ) {
    this.#session = session;
    this.#isTrial = isTrial;
    this.#retryDelaysMs = retryDelaysMs;
  }

  setStatusTag(
    { id, title, tags }: Pick<OpenProject, "id" | "title" | "tags">,
    status: string | null,
    statuses: readonly string[],
    beforeWrite: BeforeWrite<string[]> = nothing,
  ): Promise<WriteResult> {
    const subject = { what: "Setting the status tag of", title, id };
    return attempt(subject, async () => {
      if (haveSameTags(tags, withStatusTag(tags, status, statuses)))
        return { ok: true, id, alsoChanged: [] };
      const current = await this.#readBeforeWrite(id);
      const wanted = withStatusTag(current.tags, status, statuses);
      if (haveSameTags(current.tags, wanted))
        return { ok: true, id, alsoChanged: [] };
      await beforeWrite(current.tags, wanted);
      return this.#update(id, { tags: wanted }, (found) =>
        haveSameTags(found.tags, wanted) ? undefined : notShown(),
      );
    });
  }

  writeNote(
    { id, title, notes }: Pick<OpenProject, "id" | "title" | "notes">,
    text: string,
    beforeWrite: BeforeWrite<string> = nothing,
  ): Promise<WriteResult> {
    const subject = { what: "Writing the note of", title, id };
    return attempt(subject, async () => {
      const current = await this.#readBeforeWrite(id);
      if (current.notes !== notes)
        throw new NotSentError("the note has changed since it was read");
      if (current.notes === text)
        return { ok: true, id, alsoChanged: [], notes: text };
      await beforeWrite(current.notes, text);
      return this.#update(id, { notes: text }, (found) => {
        if (found.notes === text) return undefined;
        if (found.notes === notes) return notShown();
        return { reason: "the note reads back differently", written: "yes" };
      });
    });
  }

  createProject(
    project: NewProject,
    { beforeWrite = nothing, onCreated = nothing }: CreationSteps = {},
  ): Promise<WriteResult> {
    const { title, notes, area, list, status } = project;
    return attempt({ what: "Creating", title }, async () => {
      const areaId = area === null ? null : await this.#findAreaId(area);
      const titlesBefore = await readTitles(this.#session);
      const wanted = normalizeTitle(title);
      if (
        [...titlesBefore.values()].some((one) => normalizeTitle(one) === wanted)
      )
        throw new NotSentError("Things already has a project with this title");
      await beforeWrite();
      const sent = await this.#change({
        type: "project",
        operation: "create",
        id: NEW_PROJECT_ID,
        attributes: {
          title,
          when: list,
          tags: status === null ? [] : [status],
          ...(notes === "" ? {} : { notes }),
          ...(areaId === null ? {} : { "area-id": areaId }),
        },
      });
      const id = newIdIn(sent.answer);
      if (id === undefined || titlesBefore.has(id))
        throw new FailedWriteError({
          reason: joined(
            sent.unclear ?? describeWrongId(id),
            ...describeOthers(sent.alsoChanged),
          ),
          written: "maybe",
        });
      await onCreated(id);
      return this.#confirm(id, sent, (found) => {
        const wrong = findDifferences(found, project, areaId);
        if (wrong.length === 0) return undefined;
        const reason = `the new project ${id} reads back with a different ${wrong.join(", ")}`;
        return { reason, written: "yes" };
      });
    });
  }

  async #readBeforeWrite(id: string): Promise<ProjectItem> {
    const current = await readProject(this.#session, id);
    if (!current) throw new NotSentError("the project is no longer there");
    const problem = NOT_WRITABLE[current.state];
    if (problem) throw new NotSentError(problem);
    return current;
  }

  async #findAreaId(name: string): Promise<string> {
    const areas = await readAreas(this.#session);
    const matches = areas.filter((area) => area.name === name);
    if (matches.length === 1) return matches[0]!.id;
    const problem = matches.length ? "is more than one area" : "is no area";
    throw new NotSentError(`there ${problem} named "${name}"`);
  }

  async #update(
    id: string,
    attributes: JsonObject,
    findProblem: FindProblem,
  ): Promise<WriteResult> {
    const item = { type: "project", operation: "update", id, attributes };
    return this.#confirm(id, await this.#change(item), findProblem);
  }

  async #change(item: JsonObject): Promise<Sent> {
    if (this.#isTrial)
      throw new NotSentError(
        "the trial is on, so nothing in Things is changed",
      );
    const sentAt = performance.now();
    try {
      const answer = await this.#session.callTool("CreateOrUpdateItems", {
        items: [item],
      });
      return {
        sentAt,
        answer,
        alsoChanged: otherChanges(answer, newIdIn(answer) ?? item.id),
      };
    } catch (error) {
      if (!(error instanceof ThingsError) || error.isCertainlyNotWritten)
        throw error;
      return { sentAt, unclear: error.message, alsoChanged: [] };
    }
  }

  async #confirm(
    id: string,
    { sentAt, unclear, alsoChanged }: Sent,
    findProblem: FindProblem,
  ): Promise<WriteResult> {
    let problem = notShown();
    let notes: string | undefined;
    for (const delay of this.#retryDelaysMs) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      const found = await this.#readBack(id);
      if (found instanceof ThingsError) {
        problem = { reason: found.message, written: "maybe" };
        break;
      }
      notes = found?.notes;
      const remaining = found ? findProblem(found) : notShown();
      if (!remaining) {
        const shownAfterMs = Math.round(performance.now() - sentAt);
        return { ok: true, id, alsoChanged, notes, shownAfterMs };
      }
      problem = remaining;
    }
    const reason = joined(
      unclear,
      problem.reason,
      ...describeOthers(alsoChanged),
    );
    const written = unclear ? "maybe" : problem.written;
    throw new FailedWriteError({ reason, written }, id, notes);
  }

  async #readBack(id: string): Promise<ProjectItem | ThingsError | undefined> {
    try {
      return await readProject(this.#session, id);
    } catch (error) {
      if (error instanceof ThingsError) return error;
      throw error;
    }
  }
}

async function nothing(): Promise<void> {}

async function attempt(
  subject: Subject,
  write: () => Promise<WriteResult>,
): Promise<WriteResult> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof FailedWriteError) {
      const { message: reason, written, id, notes } = error;
      return { ...failed({ id, ...subject, reason, written }), notes };
    }
    if (!(error instanceof ThingsError)) throw error;
    return failed({ ...subject, reason: error.message, written: "no" });
  }
}

function failed(
  options: ConstructorParameters<typeof WriteFailure>[0],
): WriteResult {
  return { ok: false, failure: new WriteFailure(options) };
}

function notShown(): Problem {
  return {
    reason: "the change does not show when the project is read back",
    written: "maybe",
  };
}

function newIdIn(answer: JsonObject | undefined): string | undefined {
  const assigned = answer?.assignedIDs;
  const id = isObject(assigned) ? assigned[NEW_PROJECT_ID] : undefined;
  return isText(id) && id !== "" ? id : undefined;
}

function describeWrongId(id: string | undefined): string {
  if (id === undefined)
    return "the answer from Things does not say which id the new project got";
  return "Things answered with the id of a project that was there before";
}

function otherChanges(
  { effects = [], moreEffects = {} }: JsonObject,
  ownId: unknown,
): string[] {
  const listed: unknown[] = Array.isArray(effects) ? effects : [effects];
  const others = listed.filter((item) => !isObject(item) || item.id !== ownId);
  const hasMore = !isObject(moreEffects) || Object.keys(moreEffects).length > 0;
  const names = others.map((item) =>
    isObject(item) ? `${String(item.type)} ${String(item.id)}` : "unknown item",
  );
  if (hasMore) names.push("more that Things does not list");
  return names;
}

function describeOthers(names: string[]): string[] {
  if (names.length === 0) return [];
  return [`Things says that other items changed too: ${names.join(", ")}`];
}

function joined(...reasons: (string | undefined)[]): string {
  return reasons
    .filter((reason) => reason !== undefined)
    .map((reason) => reason.replace(/\.$/, ""))
    .join("; ");
}

function findDifferences(
  found: ProjectItem,
  { title, notes, list, status }: NewProject,
  areaId: string | null,
): string[] {
  const isSame: Record<string, boolean> = {
    title: found.title === title,
    note: found.notes === notes,
    area: found.areaId === areaId,
    list: found.list === list,
    "status tag": haveSameTags(found.tags, status === null ? [] : [status]),
    state: found.state === "open",
  };
  return Object.keys(isSame).filter((name) => !isSame[name]);
}

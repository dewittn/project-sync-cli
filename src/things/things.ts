import { McpSession, type SessionOptions } from "./mcp-session.ts";
import {
  type BeforeWrite,
  type CreationSteps,
  type NewProject,
  ProjectWriter,
  type WriteResult,
} from "./project-writer.ts";
import type { OpenProject, ThingsProjects } from "./projects.ts";
import { readCreatedSince, readProjects } from "./read-projects.ts";

export type ThingsOptions = SessionOptions & {
  isTrial: boolean;
  retryDelaysMs?: number[];
};

export type ThingsSource = Pick<
  Things,
  | "readProjects"
  | "readCreatedSince"
  | "setStatusTag"
  | "writeNote"
  | "createProject"
>;

export class Things {
  readonly #session: McpSession;
  readonly #writer: ProjectWriter;

  private constructor(
    session: McpSession,
    writing: ConstructorParameters<typeof ProjectWriter>[1],
  ) {
    this.#session = session;
    this.#writer = new ProjectWriter(session, writing);
  }

  static async open({
    isTrial,
    fake,
    timeoutMs,
    progress,
    retryDelaysMs,
  }: ThingsOptions): Promise<Things> {
    const session = await McpSession.open({ fake, timeoutMs, progress });
    return new Things(session, { isTrial, retryDelaysMs });
  }

  readProjects(): Promise<ThingsProjects> {
    return readProjects(this.#session);
  }

  readCreatedSince(start: Date): Promise<OpenProject[]> {
    return readCreatedSince(this.#session, start);
  }

  setStatusTag(
    project: Pick<OpenProject, "id" | "title" | "tags">,
    status: string | null,
    statuses: readonly string[],
    beforeWrite?: BeforeWrite<string[]>,
  ): Promise<WriteResult> {
    return this.#writer.setStatusTag(project, status, statuses, beforeWrite);
  }

  writeNote(
    project: Pick<OpenProject, "id" | "title" | "notes">,
    text: string,
    beforeWrite?: BeforeWrite<string>,
  ): Promise<WriteResult> {
    return this.#writer.writeNote(project, text, beforeWrite);
  }

  createProject(
    project: NewProject,
    steps?: CreationSteps,
  ): Promise<WriteResult> {
    return this.#writer.createProject(project, steps);
  }

  close(): Promise<void> {
    return this.#session.close();
  }
}

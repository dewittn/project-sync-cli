import { McpSession, type SessionOptions } from "./mcp-session.ts";
import {
  type NewProject,
  ProjectWriter,
  type WriteResult,
} from "./project-writer.ts";
import type { OpenProject, ThingsProjects } from "./projects.ts";
import { readProjects } from "./read-projects.ts";

export type ThingsOptions = SessionOptions & {
  retryDelaysMs?: number[];
};

export class Things {
  readonly #session: McpSession;
  readonly #writer: ProjectWriter;

  private constructor(session: McpSession, retryDelaysMs?: number[]) {
    this.#session = session;
    this.#writer = new ProjectWriter(session, retryDelaysMs);
  }

  static async open({
    fake,
    timeoutMs,
    progress,
    retryDelaysMs,
  }: ThingsOptions = {}): Promise<Things> {
    const session = await McpSession.open({ fake, timeoutMs, progress });
    return new Things(session, retryDelaysMs);
  }

  readProjects(): Promise<ThingsProjects> {
    return readProjects(this.#session);
  }

  setStatusTag(
    project: Pick<OpenProject, "id" | "title" | "tags">,
    status: string,
    statuses: readonly string[],
  ): Promise<WriteResult> {
    return this.#writer.setStatusTag(project, status, statuses);
  }

  writeNote(
    project: Pick<OpenProject, "id" | "title" | "notes">,
    text: string,
  ): Promise<WriteResult> {
    return this.#writer.writeNote(project, text);
  }

  createProject(
    project: NewProject,
    onCreated?: (id: string) => void,
  ): Promise<WriteResult> {
    return this.#writer.createProject(project, onCreated);
  }

  close(): Promise<void> {
    return this.#session.close();
  }
}

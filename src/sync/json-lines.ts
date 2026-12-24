import { Failure } from "../failure.ts";
import type { HomeFile } from "../home/files.ts";
import type { Home } from "../home/home.ts";

export type RecordsHome = Pick<
  Home,
  "folder" | "read" | "appendDurably" | "shorten"
>;

export class RecordsError extends Failure {
  override name = "RecordsError";
}

export class JsonLines<T extends object> {
  readonly entries: T[];
  readonly #home: RecordsHome;
  readonly #name: HomeFile;
  #unfinished: string;
  readonly #finishedBytes: number;

  private constructor(
    home: RecordsHome,
    name: HomeFile,
    entries: T[],
    finishedText: string,
    unfinished: string,
  ) {
    this.#home = home;
    this.#name = name;
    this.entries = entries;
    this.#finishedBytes = new TextEncoder().encode(finishedText).length;
    this.#unfinished = unfinished;
  }

  static async open<T extends object>(
    home: RecordsHome,
    name: HomeFile,
  ): Promise<JsonLines<T>> {
    const text = (await home.read(name)) ?? "";
    const end = text.lastIndexOf("\n") + 1;
    const [finished, unfinished] = [text.slice(0, end), text.slice(end)];
    const entries = finished.split("\n").flatMap((line, index) => {
      if (line.trim() === "") return [];
      const entry = parse<T>(line);
      if (entry) return [entry];
      throw new Failure(
        `Line ${index + 1} of ${name} in ${home.folder} cannot be read, so nothing was changed. Correct or remove that line.`,
      );
    });
    const last = parse<T>(unfinished);
    if (last) entries.push(last);
    return new JsonLines(home, name, entries, finished, unfinished);
  }

  async append(entry: T): Promise<void> {
    try {
      await this.#endLastLine();
      await this.#home.appendDurably(this.#name, `${JSON.stringify(entry)}\n`);
    } catch (error) {
      throw new RecordsError(
        `The sync stopped, because its records could not be written. ${(error as Error).message}`,
      );
    }
    this.entries.push(entry);
  }

  async #endLastLine(): Promise<void> {
    if (!this.#unfinished) return;
    if (parse(this.#unfinished))
      await this.#home.appendDurably(this.#name, "\n");
    else await this.#home.shorten(this.#name, this.#finishedBytes);
    this.#unfinished = "";
  }
}

function parse<T extends object>(line: string): T | undefined {
  try {
    const value: unknown = JSON.parse(line);
    const isObject =
      typeof value === "object" && value !== null && !Array.isArray(value);
    return isObject ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

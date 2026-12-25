import type { TestCli } from "./test-cli.ts";

const LIMIT_MS = 20_000;
const POLL_MS = 5;
const KEYS_APART_MS = 10;
const COLUMNS = 80;
const ROWS = 24;
const END_OF_LIST = "keeps your answers.";
const CHOICE = /^ +(\d+) {2}(.*)$/;

export class Pty {
  readonly #cli: Pick<TestCli, "source" | "userHome" | "dir">;
  readonly #terminal: Bun.Terminal;
  #screen = "";
  #read = 0;

  constructor(cli: Pick<TestCli, "source" | "userHome" | "dir">) {
    this.#cli = cli;
    const decoder = new TextDecoder();
    this.#terminal = new Bun.Terminal({
      cols: COLUMNS,
      rows: ROWS,
      data: (_, bytes) =>
        void (this.#screen += decoder.decode(bytes, { stream: true })),
    });
  }

  get raw(): string {
    return this.#screen;
  }

  get screen(): string {
    return Bun.stripANSI(this.#screen).replaceAll("\r\n", "\n");
  }

  start(args: string[], env: Record<string, string> = {}) {
    return this.#spawn([...this.#cli.source, ...args], env);
  }

  async modes(): Promise<string> {
    const from = this.#screen.length;
    await this.#spawn(["/bin/stty", "-g"], {}).exited;
    await this.until(() => this.#screen.slice(from).includes("\n"));
    return this.#screen.slice(from).trim();
  }

  write(text: string): void {
    this.#terminal.write(text);
  }

  async see(text: string): Promise<string> {
    let end = -1;
    await this.until(() => {
      end = this.#screen.indexOf(text, this.#read);
      return end !== -1;
    }, text);
    const passed = this.#screen.slice(this.#read, end + text.length);
    this.#read = end + text.length;
    return Bun.stripANSI(passed).replaceAll("\r\n", "\n");
  }

  async pick(label: string): Promise<string> {
    const shown = await this.see(END_OF_LIST);
    await this.see("> ");
    const start = shown.lastIndexOf("\n\n", shown.lastIndexOf(" 1  "));
    const listed = shown.slice(Math.max(start, 0)).split("\n");
    let number = "";
    for (const line of listed) {
      const [, found, text = line] = CHOICE.exec(line) ?? [];
      number = found ?? number;
      if (number && text.includes(label)) {
        await this.enter(number);
        return shown;
      }
    }
    throw new Error(`No choice holds "${label}":\n${shown}`);
  }

  async type(text: string): Promise<void> {
    await this.see("(nothing goes back):");
    await this.see("> ");
    await this.enter(text);
  }

  async enter(text: string): Promise<void> {
    this.write(text);
    await this.see(text);
    await Bun.sleep(KEYS_APART_MS);
    this.write("\r");
  }

  async until(isDone: () => boolean, what = "more output"): Promise<void> {
    const deadline = Date.now() + LIMIT_MS;
    while (!isDone()) {
      if (Date.now() > deadline)
        throw new Error(`Not seen: ${what}\n${this.screen}`);
      await Bun.sleep(POLL_MS);
    }
  }

  close(): void {
    this.#terminal.close();
  }

  #spawn(command: string[], env: Record<string, string>) {
    const { userHome, dir } = this.#cli;
    return Bun.spawn(command, {
      env: { PATH: process.env.PATH, HOME: userHome, TERM: "xterm", ...env },
      cwd: dir,
      terminal: this.#terminal,
    });
  }
}

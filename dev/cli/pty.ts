import type { TestCli } from "./test-cli.ts";
import { VirtualScreen } from "./virtual-screen.ts";

const LIMIT_MS = 20_000;
const POLL_MS = 5;
const KEYS_APART_MS = 60;
const LISTED = /^(?:> | {2,3}| ❯ )(\d+) +(.*)$/;
const POINTED = /^(?: ❯|>) \d/;

type Cli = Pick<TestCli, "source" | "userHome" | "dir">;

export class Pty {
  readonly drawn: VirtualScreen;
  readonly #cli: Cli;
  readonly #terminal: Bun.Terminal;
  #screen = "";
  #read = 0;
  #child: Bun.Subprocess | undefined;

  constructor(cli: Cli, columns = 80, rows = 24) {
    this.#cli = cli;
    this.drawn = new VirtualScreen(columns, rows);
    const decoder = new TextDecoder();
    this.#terminal = new Bun.Terminal({
      cols: columns,
      rows,
      data: (_, bytes) => {
        const text = decoder.decode(bytes, { stream: true });
        this.#screen += text;
        this.drawn.write(text);
      },
    });
  }

  get raw(): string {
    return this.#screen;
  }

  get screen(): string {
    return Bun.stripANSI(this.#screen).replaceAll("\r\n", "\n");
  }

  get pointed(): string {
    return this.#rows.find((row) => POINTED.test(row)) ?? "";
  }

  get #rows(): string[] {
    return this.drawn.text.split("\n");
  }

  start(args: string[], env: Record<string, string> = {}): Bun.Subprocess {
    this.#child = this.#spawn([...this.#cli.source, ...args], env);
    return this.#child;
  }

  async modes(): Promise<string> {
    const from = this.#screen.length;
    await this.#spawn(["/bin/stty", "-g"], {}).exited;
    await this.until(() => this.#screen.slice(from).includes("\n"));
    return this.#screen.slice(from).trim();
  }

  resize(columns: number, rows: number): void {
    this.drawn.resize(columns, rows);
    this.#terminal.resize(columns, rows);
    this.#child?.kill("SIGWINCH");
  }

  write(text: string): void {
    this.#terminal.write(text);
  }

  async press(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.write(key);
      await Bun.sleep(KEYS_APART_MS);
    }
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

  async seeDrawn(text: string): Promise<void> {
    await this.until(() => this.drawn.text.includes(text), text);
  }

  async pick(label: string): Promise<void> {
    let number: string | undefined;
    await this.until(() => {
      if (!this.pointed) return false;
      const listed = this.#rows.map((row) => LISTED.exec(row));
      number = listed.find((row) => row?.[2]!.includes(label))?.[1];
      return number !== undefined;
    }, label);
    await this.press(...number!, "\r");
  }

  async enter(text: string): Promise<void> {
    await this.press(text, "\r");
  }

  async until(isDone: () => boolean, what = "more output"): Promise<void> {
    const deadline = Date.now() + LIMIT_MS;
    while (!isDone()) {
      if (Date.now() > deadline)
        throw new Error(`Not seen: ${what}\n${this.drawn.text}`);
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

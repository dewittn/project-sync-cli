import { splitGraphemes, widthOf } from "../../src/prompts/text-width.ts";

type Page = { cells: string[][]; row: number; column: number };

const ESCAPE = "\u001b";
const CONTROL = /^\[([?0-9;]*)([A-Za-z])/;
const LONGEST_CONTROL = 20;
const NOT_PLAIN = /[\p{Control}]/u;
const MODE_ON = "h";

export class VirtualScreen {
  isAlternate = false;
  isCursorShown = true;
  #page: Page;
  #ordinary: Page;
  #columns: number;
  #rows: number;
  #unread = "";
  #held: string | null = null;

  constructor(columns: number, rows: number) {
    this.#columns = columns;
    this.#rows = rows;
    this.#page = this.#emptyPage();
    this.#ordinary = this.#page;
  }

  get text(): string {
    return this.#held ?? this.#readPage();
  }

  #readPage(): string {
    return this.#page.cells.map((row) => row.join("").trimEnd()).join("\n");
  }

  resize(columns: number, rows: number): void {
    this.#columns = columns;
    this.#rows = rows;
    for (const page of new Set([this.#page, this.#ordinary])) {
      const old = page.cells;
      page.cells = Array.from({ length: rows }, (_, row) =>
        Array.from({ length: columns }, (_, at) => old[row]?.[at] ?? " "),
      );
      page.row = Math.min(page.row, rows - 1);
      page.column = Math.min(page.column, columns - 1);
    }
  }

  write(text: string): void {
    let left = this.#unread + text;
    this.#unread = "";
    while (left) {
      const taken = this.#take(left);
      if (!taken) {
        this.#unread = left;
        return;
      }
      left = left.slice(taken);
    }
  }

  #take(text: string): number {
    const page = this.#page;
    if (text.startsWith("\r")) page.column = 0;
    if (text.startsWith("\n")) this.#moveDown();
    if (text.startsWith("\r") || text.startsWith("\n")) return 1;
    if (!text.startsWith(ESCAPE)) {
      const end = text.search(NOT_PLAIN);
      const plain = end === -1 ? text : text.slice(0, Math.max(end, 1));
      for (const letter of splitGraphemes(plain)) this.#put(letter);
      return plain.length;
    }
    const [control, value = "", kind = ""] = CONTROL.exec(text.slice(1)) ?? [];
    if (!control) return text.length < LONGEST_CONTROL ? 0 : 1;
    this.#obey(value, kind);
    return ESCAPE.length + control.length;
  }

  #obey(value: string, kind: string): void {
    const page = this.#page;
    const [row, column] = [page.cells[page.row]!, page.column];
    if (kind === "H") [page.row, page.column] = [0, 0];
    if (kind === "K") row.fill(" ", value === "2" ? 0 : column);
    if (value === "?25") this.isCursorShown = kind === MODE_ON;
    if (value === "?2026")
      this.#held = kind === MODE_ON ? this.#readPage() : null;
    if (value !== "?1049") return;
    this.isAlternate = kind === MODE_ON;
    if (this.isAlternate) this.#ordinary = page;
    this.#page = this.isAlternate ? this.#emptyPage() : this.#ordinary;
  }

  #put(letter: string): void {
    const page = this.#page;
    const width = widthOf(letter);
    if (page.column + width > this.#columns) {
      page.column = 0;
      this.#moveDown();
    }
    const row = page.cells[page.row]!;
    row[page.column] = letter;
    if (width === 2) row[page.column + 1] = "";
    page.column += width;
  }

  #moveDown(): void {
    const page = this.#page;
    if (page.row < this.#rows - 1) {
      page.row++;
      return;
    }
    page.cells.shift();
    page.cells.push(this.#emptyRow());
  }

  #emptyPage(): Page {
    const cells = Array.from({ length: this.#rows }, () => this.#emptyRow());
    return { cells, row: 0, column: 0 };
  }

  #emptyRow(): string[] {
    return Array.from({ length: this.#columns }, () => " ");
  }
}

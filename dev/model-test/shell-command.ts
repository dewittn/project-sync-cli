export type ShellCommand = {
  words: string[];
  quoted: { from: number; to: number }[];
  end: number;
  isComplete: boolean;
  runsMore: boolean;
  isChanged: boolean;
};

const BLANK = /[ \t]/;
const LINE_END = /^\r?\n/;
const RUNS_MORE = /^(?:[;&|()<>`]|\$\()/;
const RUNS_MORE_IN_QUOTES = /^(?:`|\$\()/;
const ESCAPED_IN_QUOTES = /^\\["\\$`\n]/;
const PATTERN = /[*?[~]/;
const VARIABLE = /^\$(?:\d|\w+|\{[^}]*\}|[@*#?$!-])/;

export function readShellCommand(text: string): ShellCommand {
  return new ShellReader(text).read();
}

class ShellReader {
  readonly #text: string;
  readonly #words: string[] = [];
  readonly #quoted: ShellCommand["quoted"] = [];
  #at = 0;
  #word: string | null = null;
  #isComplete = true;
  #runsMore = false;
  #isChanged = false;

  constructor(text: string) {
    this.#text = text;
  }

  read(): ShellCommand {
    while (this.#at < this.#text.length && !this.#isAtEnd()) this.#readNext();
    this.#finishWord();
    return {
      words: this.#words,
      quoted: this.#quoted,
      end: Math.min(this.#at, this.#text.length),
      isComplete: this.#isComplete,
      runsMore: this.#runsMore,
      isChanged: this.#isChanged,
    };
  }

  get #rest(): string {
    return this.#text.slice(this.#at);
  }

  #isAtEnd(): boolean {
    if (LINE_END.test(this.#rest)) return true;
    if (this.#rest.startsWith("#") && this.#word === null) return true;
    this.#runsMore ||= RUNS_MORE.test(this.#rest);
    return this.#runsMore;
  }

  #readNext(): void {
    const letter = this.#text[this.#at]!;
    if (this.#expand()) return;
    if (letter === '"' || letter === "'") return this.#readQuoted(letter);
    if (letter === "\\") return this.#readEscaped();
    this.#at++;
    if (BLANK.test(letter)) return this.#finishWord();
    if (PATTERN.test(letter)) this.#isChanged = true;
    this.#add(letter);
  }

  #readQuoted(quote: string): void {
    const quoted = { from: this.#at++, to: this.#text.length };
    this.#quoted.push(quoted);
    this.#add("");
    while (this.#at < this.#text.length) {
      const letter = this.#text[this.#at]!;
      if (letter === quote) {
        quoted.to = this.#at++;
        return;
      }
      if (quote === '"' && RUNS_MORE_IN_QUOTES.test(this.#rest)) {
        this.#runsMore = true;
        break;
      }
      if (quote === '"' && this.#expand()) continue;
      if (quote === '"' && ESCAPED_IN_QUOTES.test(this.#rest)) {
        this.#readEscaped();
        continue;
      }
      this.#add(letter);
      this.#at++;
    }
    this.#isComplete = false;
  }

  #readEscaped(): void {
    const escaped = this.#text[this.#at + 1] ?? "";
    if (escaped !== "\n") this.#add(escaped);
    this.#at += 2;
  }

  #expand(): boolean {
    const [variable] = this.#rest.match(VARIABLE) ?? [];
    if (!variable) return false;
    this.#isChanged = true;
    this.#at += variable.length;
    return true;
  }

  #add(text: string): void {
    this.#word = (this.#word ?? "") + text;
  }

  #finishWord(): void {
    if (this.#word === null) return;
    this.#words.push(this.#word);
    this.#word = null;
  }
}

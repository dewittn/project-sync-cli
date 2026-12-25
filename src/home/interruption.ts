type Signal = "SIGINT" | "SIGTERM" | "SIGHUP";
type Options = { more?: Signal[]; endsOnSecond?: boolean };

const SIGNALS: Signal[] = ["SIGINT", "SIGTERM"];

export class Interruption {
  #isAsked = false;
  readonly #onSignal: () => void;
  readonly #signals: Signal[];

  private constructor(
    announce: () => void,
    { more = [], endsOnSecond = true }: Options,
  ) {
    this.#signals = [...SIGNALS, ...more];
    this.#onSignal = () => {
      this.#isAsked = true;
      if (endsOnSecond) this.release();
      announce();
    };
  }

  static watch(announce: () => void, options: Options = {}): Interruption {
    const interruption = new Interruption(announce, options);
    for (const signal of interruption.#signals)
      process.on(signal, interruption.#onSignal);
    return interruption;
  }

  get isAsked(): boolean {
    return this.#isAsked;
  }

  release(): void {
    for (const signal of this.#signals) process.off(signal, this.#onSignal);
  }
}

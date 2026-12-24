const SIGNALS = ["SIGINT", "SIGTERM"] as const;

export class Interruption {
  #isAsked = false;
  readonly #onSignal: () => void;

  private constructor(announce: () => void) {
    this.#onSignal = () => {
      this.#isAsked = true;
      this.release();
      announce();
    };
  }

  static watch(announce: () => void): Interruption {
    const interruption = new Interruption(announce);
    for (const signal of SIGNALS) process.on(signal, interruption.#onSignal);
    return interruption;
  }

  get isAsked(): boolean {
    return this.#isAsked;
  }

  release(): void {
    for (const signal of SIGNALS) process.off(signal, this.#onSignal);
  }
}

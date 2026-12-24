export class KillSwitch {
  readonly passed: string[] = [];
  readonly killed = Promise.withResolvers<"killed">();
  readonly #at: number;
  #isDead = false;

  constructor(at = Infinity) {
    this.#at = at;
  }

  async pass(point: string): Promise<void> {
    await this.live();
    this.passed.push(point);
    if (this.passed.length !== this.#at) return;
    this.#isDead = true;
    this.killed.resolve("killed");
    await this.live();
  }

  live(): Promise<void> {
    return this.#isDead ? new Promise(() => {}) : Promise.resolve();
  }
}

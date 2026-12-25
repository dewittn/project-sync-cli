import type { Key } from "./keys.ts";
import { isReturn } from "./menu.ts";

export const TOO_SOON_MS = 700;
const REPEAT_MS = 150;
const LATE_MS = 100;
const LONGEST_HOLD_MS = 2500;

export class ReturnGate {
  #lastReturn = -Infinity;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #waiting: (() => void) | undefined;

  pass(key: Key, deliver: () => void): "ignored" | undefined {
    const waiting = this.#waiting;
    this.close();
    if (!isReturn(key)) {
      waiting?.();
      this.#lastReturn = -Infinity;
      return void deliver();
    }
    const now = performance.now();
    const gap = now - this.#lastReturn;
    const isInPaste = key.isPasted && !key.number;
    if (!isInPaste || gap < Infinity) this.#lastReturn = now;
    if (isInPaste) return void deliver();
    if (gap < TOO_SOON_MS) return "ignored";
    if (gap > LONGEST_HOLD_MS || key.number) return void deliver();
    this.#waiting = deliver;
    this.#wait();
    return undefined;
  }

  #wait(): void {
    const start = performance.now();
    this.#timer = setTimeout(() => {
      const isLate = performance.now() - start > REPEAT_MS + LATE_MS;
      if (isLate) return this.#wait();
      this.flush();
    }, REPEAT_MS);
  }

  flush(): void {
    const waiting = this.#waiting;
    this.close();
    waiting?.();
  }

  close(): void {
    clearTimeout(this.#timer);
    this.#waiting = undefined;
  }
}

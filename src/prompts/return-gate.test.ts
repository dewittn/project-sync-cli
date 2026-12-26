import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { Key } from "./keys.ts";
import { ReturnGate } from "./return-gate.ts";

const RETURN: Key = {
  name: "return",
  text: "",
  isCtrl: false,
  isPasted: false,
};
const DOWN: Key = { ...RETURN, name: "down" };
const AFTER_WAITING_MS = 250;
const SLOW_PRESS_MS = 800;
const REPEAT_RATES = [15, 30, 45, 60, 75, 90, 105, 120];
const DELAYS = [0, 225, 375, 500, 1000, 1800];

type Gated = { delivered: string[]; press: (key: Key) => void };

const wait = (ms: number) => void jest.advanceTimersByTime(ms);

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

function withGate(work: (gated: Gated) => void): void {
  const gate = new ReturnGate();
  const delivered: string[] = [];
  work({
    delivered,
    press: (key) => gate.pass(key, () => void delivered.push(key.name)),
  });
  gate.close();
}

for (const delay of DELAYS)
  test(`a Return held down counts once at every repeat rate, when the first repeat comes after ${delay || "no"} ms`, () => {
    for (const every of REPEAT_RATES)
      withGate(({ press, delivered }) => {
        press(RETURN);
        wait(delay || every);
        for (let held = 0; held < 700; held += every) {
          press(RETURN);
          wait(every);
        }
        wait(AFTER_WAITING_MS);
        expect({ every, delivered }).toEqual({
          every,
          delivered: ["return"],
        });
      });
  });

test("a Return held just long enough for one repeat counts once, and at once", () => {
  for (const delay of [225, 300, 375, 500, 600])
    withGate(({ press, delivered }) => {
      press(RETURN);
      expect(delivered).toEqual(["return"]);
      wait(delay);
      press(RETURN);
      wait(AFTER_WAITING_MS);
      expect({ delay, delivered }).toEqual({
        delay,
        delivered: ["return"],
      });
    });
});

test("a Return that waits is delivered at once when the gate is emptied", () => {
  const gate = new ReturnGate();
  const delivered: number[] = [];
  gate.pass(RETURN, () => void delivered.push(1));
  wait(SLOW_PRESS_MS);
  gate.pass(RETURN, () => void delivered.push(2));
  gate.flush();
  gate.flush();
  expect(delivered).toEqual([1, 2]);
});

test("two presses of Return, one after the other, both count", () => {
  withGate(({ press, delivered }) => {
    press(RETURN);
    wait(SLOW_PRESS_MS);
    press(RETURN);
    expect(delivered).toHaveLength(1);
    wait(AFTER_WAITING_MS);
    expect(delivered).toHaveLength(2);
  });
});

test("a Return after another key counts at once, and one that waits is not overtaken", () => {
  withGate(({ press, delivered }) => {
    press(RETURN);
    press(DOWN);
    press(RETURN);
    expect(delivered).toEqual(["return", "down", "return"]);
    wait(SLOW_PRESS_MS);
    press(RETURN);
    press(DOWN);
    expect(delivered.slice(3)).toEqual(["return", "down"]);
  });
});

test("a pasted Return is passed on as pasted, and a closed gate delivers nothing", () => {
  withGate(({ press, delivered }) => {
    press({ ...RETURN, isPasted: true });
    press(RETURN);
    expect(delivered).toHaveLength(2);
  });
  const gate = new ReturnGate();
  const delivered: number[] = [];
  gate.pass(RETURN, () => void delivered.push(1));
  wait(SLOW_PRESS_MS);
  gate.pass(RETURN, () => void delivered.push(2));
  gate.close();
  wait(AFTER_WAITING_MS);
  expect(delivered).toEqual([1]);
});

test("when the program was busy, a Return that waited is held until the keys that came meanwhile are read", async () => {
  jest.useRealTimers();
  const gate = new ReturnGate();
  let delivered = 0;
  const press = () => gate.pass(RETURN, () => void delivered++);

  press();
  await Bun.sleep(SLOW_PRESS_MS);
  press();
  Bun.sleepSync(SLOW_PRESS_MS);
  await Bun.sleep(1);
  press();
  press();
  await Bun.sleep(AFTER_WAITING_MS);
  expect(delivered).toBe(1);
  gate.close();
});

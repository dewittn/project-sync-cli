import { expect, test } from "bun:test";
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

async function withGate(work: (gated: Gated) => Promise<void>): Promise<void> {
  const gate = new ReturnGate();
  const delivered: string[] = [];
  await work({
    delivered,
    press: (key) => gate.pass(key, () => void delivered.push(key.name)),
  });
  gate.close();
}

for (const delay of DELAYS)
  test.concurrent(
    `a Return held down counts once at every repeat rate, when the first repeat comes after ${delay || "no"} ms`,
    async () => {
      await Promise.all(
        REPEAT_RATES.map((every) =>
          withGate(async ({ press, delivered }) => {
            press(RETURN);
            await Bun.sleep(delay || every);
            for (let held = 0; held < 700; held += every) {
              press(RETURN);
              await Bun.sleep(every);
            }
            await Bun.sleep(AFTER_WAITING_MS);
            expect({ every, delivered }).toEqual({
              every,
              delivered: ["return"],
            });
          }),
        ),
      );
    },
  );

test.concurrent(
  "a Return held just long enough for one repeat counts once, and at once",
  async () => {
    await Promise.all(
      [225, 300, 375, 500, 600].map((delay) =>
        withGate(async ({ press, delivered }) => {
          press(RETURN);
          expect(delivered).toEqual(["return"]);
          await Bun.sleep(delay);
          press(RETURN);
          await Bun.sleep(AFTER_WAITING_MS);
          expect({ delay, delivered }).toEqual({
            delay,
            delivered: ["return"],
          });
        }),
      ),
    );
  },
);

test.concurrent(
  "a Return that waits is delivered at once when the gate is emptied",
  async () => {
    const gate = new ReturnGate();
    const delivered: number[] = [];
    gate.pass(RETURN, () => void delivered.push(1));
    await Bun.sleep(SLOW_PRESS_MS);
    gate.pass(RETURN, () => void delivered.push(2));
    gate.flush();
    gate.flush();
    expect(delivered).toEqual([1, 2]);
  },
);

test.concurrent(
  "two presses of Return, one after the other, both count",
  async () => {
    await withGate(async ({ press, delivered }) => {
      press(RETURN);
      await Bun.sleep(SLOW_PRESS_MS);
      press(RETURN);
      expect(delivered).toHaveLength(1);
      await Bun.sleep(AFTER_WAITING_MS);
      expect(delivered).toHaveLength(2);
    });
  },
);

test.concurrent(
  "a Return after another key counts at once, and one that waits is not overtaken",
  async () => {
    await withGate(async ({ press, delivered }) => {
      press(RETURN);
      press(DOWN);
      press(RETURN);
      expect(delivered).toEqual(["return", "down", "return"]);
      await Bun.sleep(SLOW_PRESS_MS);
      press(RETURN);
      press(DOWN);
      expect(delivered.slice(3)).toEqual(["return", "down"]);
    });
  },
);

test.concurrent(
  "a pasted Return is passed on as pasted, and a closed gate delivers nothing",
  async () => {
    await withGate(async ({ press, delivered }) => {
      press({ ...RETURN, isPasted: true });
      press(RETURN);
      expect(delivered).toHaveLength(2);
    });
    const gate = new ReturnGate();
    const delivered: number[] = [];
    gate.pass(RETURN, () => void delivered.push(1));
    await Bun.sleep(SLOW_PRESS_MS);
    gate.pass(RETURN, () => void delivered.push(2));
    gate.close();
    await Bun.sleep(AFTER_WAITING_MS);
    expect(delivered).toEqual([1]);
  },
);

test("when the program was busy, a Return that waited is held until the keys that came meanwhile are read", async () => {
  await withGate(async ({ press, delivered }) => {
    press(RETURN);
    await Bun.sleep(SLOW_PRESS_MS);
    press(RETURN);
    Bun.sleepSync(SLOW_PRESS_MS);
    await Bun.sleep(1);
    press(RETURN);
    press(RETURN);
    await Bun.sleep(AFTER_WAITING_MS);
    expect(delivered).toHaveLength(1);
  });
});

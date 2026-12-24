import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { LineGate } from "./line-gate.ts";

function openGate(terminal: object = {}) {
  const source = Object.assign(new PassThrough(), terminal);
  return { source, gate: new LineGate(source as unknown as NodeJS.ReadStream) };
}

async function readNow(line: PassThrough): Promise<string> {
  await Bun.sleep(1);
  return String(line.read() ?? "");
}

test("each question gets one line, and what comes after it waits", async () => {
  const { source, gate } = openGate();
  source.write("one\rtwo\rthr");
  expect(await readNow(gate.nextLine())).toBe("one\r");
  source.write("ee\r");
  expect(await readNow(gate.nextLine())).toBe("two\r");
  expect(await readNow(gate.nextLine())).toBe("three\r");
});

test("what comes between two questions waits for the second", async () => {
  const { source, gate } = openGate();
  const first = gate.nextLine();
  source.write("one\r");
  expect(await readNow(first)).toBe("one\r");
  source.write("two\r");
  expect(await readNow(first)).toBe("");
  expect(await readNow(gate.nextLine())).toBe("two\r");
});

test("a line end split over two pieces is one line end", async () => {
  const { source, gate } = openGate();
  const first = gate.nextLine();
  source.write("one\r");
  expect(await readNow(first)).toBe("one\r");
  source.write("\ntwo\n");
  await Bun.sleep(1);
  expect(await readNow(gate.nextLine())).toBe("two\n");
});

test("a terminal is raw only while the gate is open", () => {
  const modes: boolean[] = [];
  const setRawMode = (isRaw: boolean) => void modes.push(isRaw);
  const { gate } = openGate({ isTTY: true, setRawMode });
  expect(modes).toEqual([true]);
  gate.close();
  expect(modes).toEqual([true, false]);
});

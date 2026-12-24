import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { LineGate } from "./line-gate.ts";

function openGate() {
  const source = new PassThrough();
  const gate = new LineGate(source as unknown as NodeJS.ReadStream);
  const passed = () =>
    Bun.sleep(1).then(() => String(gate.output.read() ?? ""));
  return { source, gate, passed };
}

test("nothing passes before a line is asked for, then one line at a time", async () => {
  const { source, gate, passed } = openGate();
  source.write("one\rtwo\rthr");
  expect(await passed()).toBe("");
  gate.passOneLine();
  expect(await passed()).toBe("one\r");
  source.write("ee\r");
  expect(await passed()).toBe("");
  gate.passOneLine();
  expect(await passed()).toBe("two\r");
  gate.passOneLine();
  expect(await passed()).toBe("three\r");
});

test("a line end split over two pieces is one line end", async () => {
  const { source, gate, passed } = openGate();
  gate.passOneLine();
  source.write("one\r");
  expect(await passed()).toBe("one\r");
  source.write("\ntwo\n");
  await passed();
  gate.passOneLine();
  expect(await passed()).toBe("two\n");
});

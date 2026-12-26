import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Pty } from "../../dev/cli/pty.ts";
import { type Key, Keys } from "./keys.ts";
import { addNumber } from "./numbered-list.ts";
import { withTestCli } from "../../dev/cli/test-cli.ts";

const PROGRAM = `import { Terminal } from "./src/prompts/terminal.ts";
using terminal = new Terminal({ howToChoose: "Choose.", notOnTheList: "?", tooSoon: "" });
terminal.say("Busy.");
Bun.sleepSync(400);
const choices = [{ label: "one" }, { label: "two" }];
const picked = await terminal.pick("Which?", choices, 0);
terminal.say("Picked " + String(picked));
`;

const EARLY = `import { Terminal } from "./src/prompts/terminal.ts";
using terminal = new Terminal({ howToChoose: "Choose.", notOnTheList: "?", tooSoon: "" });
const choices = [{ label: "one" }, { label: "two" }];
await terminal.pick("First?", choices, 0);
await Bun.sleep(900);
terminal.say("Now.");
await Bun.sleep(60);
const picked = await terminal.pick("Second?", choices, 0);
terminal.say("Picked " + String(picked));
`;

function press(...pieces: string[]): Key[] {
  const pressed: Key[] = [];
  const source = Object.assign(new EventEmitter(), {
    setRawMode: () => {},
    pause: () => {},
  });
  const keys = new Keys(
    source as unknown as NodeJS.ReadStream,
    (key) => void pressed.push(key),
    () => {},
  );
  for (const piece of pieces) source.emit("data", Buffer.from(piece));
  keys.close();
  return pressed;
}

const isAnswer = ({ name, isPasted, number }: Key) =>
  name === "return" && (!isPasted || number !== undefined);

test("a number and Return in one piece are typed, and every other piece with a line break is a paste", () => {
  expect(press("3\r").at(-1)).toMatchObject({ name: "return", number: "3" });
  expect(press("12\r").at(-1)).toMatchObject({ number: "12" });
  for (const pieces of [
    ["Phase 3\r"],
    ["3\n"],
    ["3\r\r"],
    ["3\r4\r"],
    [" 3\r"],
    ["\u001b[200~3\r\u001b[201~"],
    ["\u001b[200~", "3\r", "\u001b[201~"],
    ["Phase 3\rof", "\r"],
    ["Phase 3\rof", "4\r"],
  ])
    expect(press(...pieces).filter(isAnswer)).toEqual([]);
  expect(press("3", "\r").filter(isAnswer)).toHaveLength(1);
});

test("a number that is not listed is never taken for a part of it", () => {
  expect(addNumber("", "12", 5).index).toBeUndefined();
  expect(addNumber("", "3", 5).index).toBe(2);
  expect(addNumber("1", "2", 12).index).toBe(11);
});

test("a key pressed while the program was busy doesn't answer the next question", async () => {
  await withTestCli(async (cli) => {
    const file = join(cli.checkout, "probe.ts");
    await writeFile(file, PROGRAM);
    const pty = new Pty({ ...cli, source: [process.execPath, file] });
    const child = pty.start([]);
    await pty.see("Busy.");
    await Bun.sleep(100);
    pty.write("\r");
    await pty.see("> 1  one");
    await Bun.sleep(150);
    expect(pty.screen).not.toContain("Picked");
    await pty.enter("2");
    await pty.see("Picked 1");
    expect(await child.exited).toBe(0);
    pty.close();
  });
}, 300_000);

test("a Return that was held back is not given to a question that came after it", async () => {
  await withTestCli(async (cli) => {
    const file = join(cli.checkout, "probe.ts");
    await writeFile(file, EARLY);
    const pty = new Pty({ ...cli, source: [process.execPath, file] });
    const child = pty.start([]);
    await pty.see("> 1  one");
    pty.write("\r");
    await pty.see("Now.");
    pty.write("\r");
    await pty.see("Second?");
    await Bun.sleep(400);
    expect(pty.screen).not.toContain("Picked");
    await pty.enter("2");
    await pty.see("Picked 1");
    expect(await child.exited).toBe(0);
    pty.close();
  });
}, 300_000);

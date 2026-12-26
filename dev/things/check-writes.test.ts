import { expect, test } from "bun:test";
import { join } from "node:path";
import { type TestCli, withTestCli } from "../cli/test-cli.ts";
import { NEW_PROJECT_ID } from "../../src/things/allowed-calls.ts";
import { SCENARIOS, THINGS_CASES } from "../scenarios/scenarios.ts";
import {
  buildFakeThingsData,
  type FakeThingsData,
  type Faults,
} from "./fake-data.ts";

const TITLE = "Check the kite string";
const EXISTING = SCENARIOS[0]!.things[0]!.id;

function check(cli: TestCli, ...args: string[]) {
  const script = join(cli.checkout, "dev/things/check-writes.ts");
  return cli.run(args, { program: [process.execPath, script] });
}

function savedData(cli: TestCli) {
  return Bun.file(join(cli.checkout, "dev-data/fake-things.json"));
}

test("it does not start without a title", async () => {
  await withTestCli(async (cli) => {
    for (const args of [[], [""], ["a", "b", "c"]]) {
      const { exitCode, stdout, stderr } = await check(cli, ...args);
      expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
      expect(stderr).toContain("Usage");
    }
    expect(await savedData(cli).exists()).toBe(false);
  });
});

test("it writes to one new project, reads it back and changes no other", async () => {
  await withTestCli(async (cli) => {
    const { exitCode, stdout, stderr } = await check(cli, TITLE, "Personal");
    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
    expect(stdout).toContain("This writes to: The fake Things server");
    expect(stdout.match(/confirmed, \d+ ms after it was sent/g)).toHaveLength(
      4,
    );
    expect(stdout).not.toContain("DIFFERENT");

    const { items } = (await savedData(cli).json()) as FakeThingsData;
    const before = buildFakeThingsData().items;
    expect(items.slice(0, before.length)).toEqual(before);
    expect(items.slice(before.length)).toMatchObject([
      { attributes: { title: TITLE, when: "someday", tags: ["2) Stones"] } },
    ]);

    const again = await check(cli, TITLE);
    expect(again.exitCode).toBe(1);
    expect(again.stderr).toContain("There is a project with this title");
  });
});

test("it prints both texts when a note comes back differently", async () => {
  await withTestCli(async (cli) => {
    const data = {
      ...buildFakeThingsData(),
      faults: { ignoredFields: ["notes"] },
    };
    await Bun.write(savedData(cli), JSON.stringify(data));
    const { exitCode, stdout } = await check(cli, TITLE);
    expect(exitCode).toBe(1);
    expect(stdout).toContain("notes: DIFFERENT");
    expect(stdout).toContain('found: ""');
    expect(stdout).toContain("different note");
    expect(stdout).toContain("writes nothing more");
    expect(stdout).not.toContain("Set the status tag");
    expect(stdout.indexOf("The new project is")).toBeGreaterThan(-1);
    expect(stdout.indexOf("The new project is")).toBeLessThan(
      stdout.indexOf("Create the project"),
    );
  });
}, 300_000);

test.each([
  ["a closed", "completed"],
  ["a trashed", "trashed"],
  ["a repeating", "repeating"],
])("it does not start with the title of %s project", async (_, name) => {
  await withTestCli(async (cli) => {
    const { project } = THINGS_CASES.find((entry) => entry.name === name)!;
    const { exitCode, stderr } = await check(cli, project.title);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("There is a project with this title");
    expect(await savedData(cli).exists()).toBe(false);
  });
});

test.each<[string, Faults, number]>([
  ["listed first in the answer", { extraIds: [EXISTING] }, 0],
  [
    "named as the new one",
    { answer: { assignedIDs: { [NEW_PROJECT_ID]: EXISTING } } },
    1,
  ],
])("it never writes to an existing project %s", async (_, faults, expected) => {
  await withTestCli(async (cli) => {
    const before = buildFakeThingsData();
    await Bun.write(savedData(cli), JSON.stringify({ ...before, faults }));
    const { exitCode, stdout } = await check(cli, TITLE);
    expect(exitCode).toBe(expected);
    const { items } = (await savedData(cli).json()) as FakeThingsData;
    expect(items.slice(0, before.items.length)).toEqual(before.items);
    expect(stdout).not.toContain(EXISTING);
    if (expected === 1)
      expect(stdout).toContain(`Look in Things for a project named "${TITLE}"`);
  });
});

async function checkWithFaults(faults: Faults) {
  let output = "";
  let changes = 0;
  await withTestCli(async (cli) => {
    const data = { ...buildFakeThingsData(), faults };
    await Bun.write(savedData(cli), JSON.stringify(data));
    const { exitCode, stdout } = await check(cli, TITLE);
    expect(exitCode).toBe(1);
    output = stdout;
    changes = stdout.match(/ms after it was sent/g)?.length ?? 0;
  });
  return { output, changes };
}

const EFFECTS = { effects: [{ type: "project", id: EXISTING }] };

test.each([
  ["the creation", "create", 1],
  ["a tag change", "tags", 2],
  ["the note", "notes", 4],
])("it stops after %s that changed another item", async (_, on, expected) => {
  const { output, changes } = await checkWithFaults({
    answer: EFFECTS,
    answersOn: on,
  });
  expect(changes).toBe(expected);
  expect(output).toContain(`WARNING: this also changed project ${EXISTING}`);
  if (on !== "notes") expect(output).toContain("writes nothing more");
});

test("after a refusal it does not say to look for the project", async () => {
  const { output } = await checkWithFaults({
    ignoredFields: ["title"],
  });
  expect(output).toContain("This was not written.");
  expect(output).not.toContain("Look in Things");
});

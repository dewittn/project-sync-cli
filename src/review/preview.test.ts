import { expect, test } from "bun:test";
import {
  RETURN,
  ScriptedCanvas,
  SPACE,
} from "../../dev/review/scripted-canvas.ts";
import {
  walkThrough,
  withEveryIssue,
} from "../../dev/review/scripted-review.ts";
import { NAMES } from "../../dev/sync/every-issue.ts";
import { project, withWorld, type World } from "../../dev/sync/test-sync.ts";
import { BOARD } from "./wording.ts";

const NESTED = "- floor\n    - saw\n    - oil";
const FLAT = "- floor\n\n\n\n\n- saw\n\n\n\n\n- oil";

async function withShed(
  { notes, goal, name = "Build the sheds" }: Record<string, string>,
  work: (world: World) => Promise<void>,
): Promise<void> {
  const shed = project("PShed", "Build a shed", { notes, tags: ["Backlog"] });
  const records = [{ "Project Name": name, Goal: goal, Status: "Backlog" }];
  await withWorld({ projects: [shed], records }, async (world) => {
    await world.sync();
    await work(world);
  });
}

test("A Choice Shows What It Would Change: a text that only loses its indentation is marked line by line", async () => {
  await withShed({ notes: FLAT, goal: NESTED }, async (world) => {
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      RETURN,
      () => {
        for (const line of ["-     - saw", "-     - oil", "+ - saw", "+ - oil"])
          expect(canvas.last).toContain(line);
      },
      RETURN,
    ]);
    await walkThrough(world, [], { canvas });
    expect((await world.rows())[0]!.Goal).toBe(FLAT);
  });
});

test("a text that only loses empty lines is marked, and named with its indentation when it had no room", async () => {
  const [goal, notes] = ["a\n    b\n\n\nc", "a\n    b\nc\nd"];
  await withShed({ notes: "- a\n- b", goal: "- a\n\n\n- b" }, async (world) => {
    const { text } = await walkThrough(world, [RETURN]);
    expect(text).toMatch(/[-+] \(\d empty lines\)/);
  });
  await withShed({ notes: `${notes}`, goal }, async (world) => {
    const size = { columns: 60, rows: 12 };
    const { summary } = await walkThrough(world, [RETURN, RETURN, BOARD.yes], {
      size,
    });
    expect(summary).toContain("      |     b");
  });
});

test("The Review Names What It Changed: values that had no room on the screen are named afterwards, though nothing was lost", async () => {
  const name = "Build a shed";
  await withWorld(
    {
      projects: [
        project("PShed", name, { notes: "Six boards.", area: "Personal" }),
      ],
      records: [
        { "Project Name": name, Status: "Backlog" },
        { "Project Name": name, Status: "Backlog" },
      ],
      decisions: "## Ignored records\n",
    },
    async (world) => {
      await world.sync();
      const script = [RETURN, "record 1", BOARD.yes];
      const size = { columns: 60, rows: 14 };
      const { canvas, summary } = await walkThrough(world, script, { size });
      expect(canvas.text).not.toContain("+ Six boards.");
      expect(summary).toContain("NocoDB, record 1, Goal: “Six boards.”");
      expect(summary).toContain("NocoDB, record 1, Area: “Personal”");
    },
  );
});

test("what went wrong is shown with the change that was tried", async () => {
  await withEveryIssue(async (world) => {
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      NAMES.failing,
      () =>
        expect(canvas.last).toContain(
          " prjsync tried to change this, and it went wrong:\n   NocoDB, record 9, Goal: “New tail.”",
        ),
    ]);
    await walkThrough(world, [], { canvas });
  });
});

test("only what the latest sync tried is shown, not what an earlier one did", async () => {
  await withEveryIssue(async (world) => {
    world.things.project(NAMES.failing)!.attributes.notes = "Longer tail.";
    await world.sync();
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      NAMES.failing,
      () => {
        expect(canvas.last).toContain("record 9, Goal: “Longer tail.”");
        expect(canvas.last).not.toContain("New tail.");
      },
    ]);
    await walkThrough(world, [], { canvas });
  });
});

test("a joined text that was edited since shows the text as it is now, and only then", async () => {
  await withEveryIssue(async (world) => {
    const now = "The note in Things holds this now:";
    const before = await walkThrough(world, [NAMES.merged, SPACE]);
    expect(before.text).not.toContain(now);
    world.things.project(NAMES.merged)!.attributes.notes =
      "Edited since.\n    Twice.";
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      NAMES.merged,
      () =>
        expect(canvas.last).toMatch(
          /The note in Things holds this now:\n +\| Edited since\.\n +\| {5}Twice\./,
        ),
    ]);
    await walkThrough(world, [], { canvas });
  });
});

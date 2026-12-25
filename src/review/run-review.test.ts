import { expect, test } from "bun:test";
import {
  ESCAPE,
  press,
  QUIT,
  type Reaction,
  RETURN,
  ScriptedCanvas,
  SPACE,
} from "../../dev/review/scripted-canvas.ts";
import {
  choicesOf,
  walkThrough,
  withEveryIssue,
} from "../../dev/review/scripted-review.ts";
import { fillIn, showIssue } from "../../dev/sync/agent-session.ts";
import { ID_OF, NAMES, refuseWrites } from "../../dev/sync/every-issue.ts";
import { withWorld, type World } from "../../dev/sync/test-sync.ts";
import { Failure } from "../failure.ts";
import { BOARD, GROUPS } from "./wording.ts";

const LATER = "Leave it for now";
const NOT_FOR_THE_OWNER = /\b(issues?|candidates?|resolve|owner)\b/i;

function boardsOf({ frames }: ScriptedCanvas): string[] {
  return frames.filter((frame) => frame.includes(BOARD.listKeys));
}

function groupsIn(board: string): string[] {
  return Object.values(GROUPS).filter((group) => board.includes(` ${group}`));
}

function rowOf(board: string, name: string): string {
  return board.split("\n").find((row) => row.includes(name)) ?? "";
}

async function deferAsAgent(world: World, kind: string, question: string) {
  await world.syncAsAgent();
  const reply = await showIssue(world, kind);
  const command = reply.split("\n").find((line) => line.includes("--defer"))!;
  await world.resolve(fillIn(command, question));
}

async function leaveUnfinished(world: World, kind: string, flag: string) {
  await world.syncAsAgent();
  const reply = await showIssue(world, kind);
  const command = reply.split("\n").find((line) => line.includes(flag))!;
  await world.killAfterChoosing(fillIn(command, "It is the same"));
}

test("Nothing is open: the review says so and exits", async () => {
  await withWorld({ projects: [], records: [] }, async (world) => {
    await world.sync();
    const { summary, canvas } = await walkThrough(world, [RETURN]);
    expect(summary).toBe("Nothing is waiting for you.");
    expect(canvas.frames.map((frame) => frame.trim())).toEqual([
      "Reading Things and NocoDB...",
    ]);
  });
});

test("Review Walks The Open Issues: one list, grouped by kind, and any of them opens first", async () => {
  await withEveryIssue(
    async (world) => {
      const { canvas } = await walkThrough(world, [NAMES.merged, ESCAPE]);
      const [board] = boardsOf(canvas) as [string];
      expect(groupsIn(board)).toEqual([
        GROUPS.unclear_creation,
        GROUPS.unmatched_project,
        GROUPS.ambiguous_match,
        GROUPS.uuid_conflict,
        GROUPS.project_completed,
        GROUPS.invalid_value,
        GROUPS.write_failed,
        GROUPS.notes_merged,
      ]);
      expect(board).toContain("Review  9 open\n");
      expect(rowOf(board, NAMES.unclear)).toStartWith(" ❯ 1  ");
      expect(rowOf(board, NAMES.unmatched)).toContain(
        `similar to “${NAMES.similar}”`,
      );
      expect(canvas.text).toContain(
        ` ${NAMES.merged}\n The note and the Goal differed`,
      );
    },
    { isUnclear: true },
  );
});

test("An item is left for later: it stays open for next time", async () => {
  await withEveryIssue(async (world) => {
    const writes = world.writes();
    const { canvas, summary } = await walkThrough(world, [
      NAMES.ambiguous,
      LATER,
    ]);
    expect(rowOf(canvas.last, NAMES.ambiguous)).toContain("left for now");
    expect(canvas.pointed).not.toContain(NAMES.ambiguous);
    expect(summary).toBe(
      "Stopped. 8 questions are still open. Run `prjsync review` to go on.",
    );
    expect(world.writes()).toBe(writes);
    expect(choicesOf(world)).toEqual([]);
    const again = await walkThrough(world, []);
    expect(again.canvas.last).not.toContain("left for now");
    expect(again.canvas.last).toContain("8 open");
  });
});

test("An item is answered: the list shows it as done with its outcome and marks the next open one", async () => {
  await withEveryIssue(async (world) => {
    const { canvas } = await walkThrough(world, [
      NAMES.completed,
      "Set the Status",
    ]);
    expect(canvas.last).toContain("Review  7 open, 1 done");
    expect(rowOf(canvas.last, NAMES.completed)).toMatch(
      /^ {3}✓ {2}Plant the hedge +Status is “Completed: 2026”$/,
    );
    expect(canvas.pointed).toContain(NAMES.invalid);
    expect(canvas.last).toContain(` ${GROUPS.project_completed}\n`);
  });
});

test("Deferred Items Come First: the agent left a question, and it is in the list and above the choices", async () => {
  await withEveryIssue(async (world) => {
    const question = "Is the ceiling still the plan?";
    await deferAsAgent(world, "notes_merged", question);
    const { canvas } = await walkThrough(world, [RETURN, ESCAPE]);
    const [board] = boardsOf(canvas) as [string];
    expect(groupsIn(board)[0]).toBe(GROUPS.asked);
    expect(rowOf(board, NAMES.merged)).toMatch(
      /^ ❯ 1 {2}Fold paper swans +Is the ceiling still the plan\?$/,
    );
    const asked = canvas.frames.find((one) => one.includes("The agent asks"))!;
    const [before] = asked.split("❯ 1");
    expect(before).toContain(`The agent asks: ${question}`);
  });
});

test("an item the owner deferred by hand comes first, with the owner's own words", async () => {
  await withEveryIssue(async (world) => {
    const { issues } = await world.sync();
    const { key } = issues.find(({ kind }) => kind === "project_completed")!;
    world.decisions = `## Deferred issues\n- ${key} | wait for the frost\n`;
    const { canvas, text } = await walkThrough(world, [RETURN]);
    expect(text).toContain(" ❯ 1  Plant the hedge ");
    expect(canvas.last).toContain("You wrote: wait for the frost");
    expect(text).not.toContain("The agent asks");
  });
});

test("Nelson ends the review: the summary names each answered question with its outcome, and the number still open", async () => {
  await withEveryIssue(async (world) => {
    const { summary } = await walkThrough(world, [
      NAMES.unmatched,
      "Make a new record",
      NAMES.completed,
      "Set the Status",
      QUIT,
      RETURN,
    ]);
    expect(summary).toBe(
      [
        "✓ Repaint the rowing boat: new record",
        "✓ Plant the hedge: Status is “Completed: 2026”",
        "Stopped. 2 answers are saved. 6 questions are still open. Run `prjsync review` to go on.",
      ].join("\n"),
    );
  });
});

test("Stopping part-way: everything already answered is kept and the rest stays open", async () => {
  await withEveryIssue(async (world) => {
    await walkThrough(world, [
      NAMES.completed,
      "Set the Status",
      NAMES.unmatched,
      "Make a new record",
      NAMES.ambiguous,
      QUIT,
    ]);
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
    expect(await world.row(NAMES.unmatched)).toBeDefined();
    const again = await walkThrough(world, []);
    expect(again.canvas.last).toContain("Review  6 open");
  });
});

test("Linking merges two texts: the merged text is the next item, before any other", async () => {
  await withEveryIssue(async (world) => {
    const { canvas } = await walkThrough(world, [
      NAMES.unmatched,
      NAMES.similar,
    ]);
    expect(canvas.pointed).toContain(NAMES.unmatched);
    expect(canvas.last).toContain("8 open, 1 done");
    const below = canvas.last.split(GROUPS.notes_merged)[1]!;
    expect(below).toContain("❯ 9  Repaint the rowing boat");
    expect(below).toContain(NAMES.merged);
  });
});

test("a merged text comes next even when another item was deferred in the meantime", async () => {
  await withEveryIssue(async (world) => {
    const { issues } = await world.sync();
    const { key } = issues.find(({ kind }) => kind === "uuid_conflict")!;
    const { canvas } = await walkThrough(world, [
      NAMES.unmatched,
      () => (world.decisions = `## Deferred issues\n- ${key} | wait\n`),
      NAMES.similar,
    ]);
    expect(canvas.pointed).toContain(NAMES.unmatched);
  });
});

test("Choices Are Checked And Kept As They Are Made: the lock is free while a question is on screen, and what a sync changes meanwhile is asked again", async () => {
  await withEveryIssue(async (world) => {
    let locks = 0;
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      NAMES.completed,
      async () => {
        expect(locks).toBe(1);
        await world.sync();
        const row = (await world.row(NAMES.completed))!;
        await world.patch(row.Id, { Status: "Backlog" });
      },
      "Set the Status",
      async () => {
        expect(canvas.last).toContain(
          "This has changed since it was shown, so your answer was not used.",
        );
        expect(canvas.pointed).toContain(NAMES.completed);
        expect(await world.row(NAMES.completed)).toMatchObject({
          Status: "Backlog",
        });
      },
      RETURN,
      "Set the Status",
    ]);
    const { text } = await walkThrough(world, [], {
      canvas,
      lock: () => void locks++,
    });
    expect(text).toContain("- Backlog");
    expect(canvas.last).toContain("1 done");
    expect(locks).toBe(3);
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
  });
});

test("an item that was settled in the meantime is not answered again", async () => {
  await withEveryIssue(async (world) => {
    const { canvas, summary } = await walkThrough(world, [
      NAMES.completed,
      async () => {
        const row = (await world.row(NAMES.completed))!;
        await world.patch(row.Id, { Status: "Completed: 2026" });
      },
      "Set the Status",
    ]);
    expect(canvas.last).toContain("This was settled in the meantime");
    expect(rowOf(canvas.last, NAMES.completed)).toContain(BOARD.settled);
    expect(summary).toEndWith(
      "7 questions are still open. Run `prjsync review` to go on.",
    );
    expect(choicesOf(world)).toEqual([]);
  });
});

test("a sync that is running refuses the answer, and the item stays open", async () => {
  await withEveryIssue(async (world) => {
    let count = 0;
    const lock = () => {
      if (++count !== 2) return;
      const error = new Failure("Another sync is in progress.");
      error.name = "BusyError";
      throw error;
    };
    const { text } = await walkThrough(
      world,
      [NAMES.completed, "Set the Status", NAMES.completed, "Set the Status"],
      { lock },
    );
    expect(text).toContain("A sync is running at the moment");
    expect(choicesOf(world)).toEqual(["set-status by person"]);
  });
});

test("A write fails: the item stays open, the reason is shown, and the review goes on", async () => {
  await withEveryIssue(async (world) => {
    world.interfere = async (stage, { method }) =>
      stage === "before" && method === "PATCH"
        ? Response.json({ msg: "refused" }, { status: 400 })
        : undefined;
    const { canvas, summary } = await walkThrough(world, [
      NAMES.completed,
      "Set the Status",
    ]);
    expect(canvas.last).toContain("Failed: set the Status");
    expect(canvas.last).toContain("HTTP 400");
    expect(canvas.last).toContain(
      "It stays open, and the next review shows it again.",
    );
    expect(canvas.last).not.toMatch(/PATCH|http:/);
    expect(canvas.last).toContain("8 open");
    expect(summary).toContain("8 questions are still open.");
    refuseWrites(world);
    await walkThrough(world, [NAMES.completed, "Set the Status"]);
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
  });
});

test("when a side can't be read, the review says so, reads again and goes on", async () => {
  await withEveryIssue(async (world) => {
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      NAMES.completed,
      () => {
        let isBroken = true;
        world.interfere = async () => {
          if (!isBroken) return undefined;
          isBroken = false;
          return new Response("{}", { status: 400 });
        };
      },
      "Set the Status",
      () => expect(canvas.last).toContain("The request is in prjsync.log."),
      NAMES.completed,
      "Set the Status",
    ]);
    const { text, logged } = await walkThrough(world, [], { canvas });
    expect(logged).toEqual([expect.stringMatching(/^GET http/)]);
    expect(text).not.toMatch(/GET|http:/);
    expect(text).toContain("Reading both sides again...");
    expect(canvas.last).toContain("1 done");
    expect(choicesOf(world)).toEqual(["set-status by person"]);
  });
});

test("when NocoDB stays away, the summary still has each answer, what went wrong and the number still open", async () => {
  await withEveryIssue(async (world) => {
    const canvas = new ScriptedCanvas([
      NAMES.completed,
      "Set the Status",
      () => {
        world.interfere = async () => new Response("{}", { status: 400 });
      },
      NAMES.unmatched,
      "Make a new record",
    ]);
    const { summary, failure } = await walkThrough(world, [], {
      canvas,
      mayFail: true,
    });
    expect(failure?.message).toBe(
      "Reading again went wrong too, so the review stops here.",
    );
    expect(summary).toMatch(/^NocoDB [^\n]*HTTP 400[^\n]*prjsync\.log\.\n/);
    expect(summary).toEndWith(
      "\n✓ Plant the hedge: Status is “Completed: 2026”\nStopped. 1 answer is saved. 7 questions are still open. Run `prjsync review` to go on.",
    );
  });
});

test("what an answer changed beyond the preview stays in the summary, however many answers follow", async () => {
  await withEveryIssue(async (world) => {
    const { canvas, summary } = await walkThrough(world, [
      NAMES.unmatched,
      () => {
        const { attributes } = world.things.project(NAMES.unmatched)!;
        attributes.tags = ["On Hold"];
      },
      "Link to",
      NAMES.completed,
      "Set the Status",
    ]);
    expect(canvas.last).toContain("2 done");
    expect(canvas.last).not.toContain("On Hold");
    expect(summary).toStartWith(
      "Repaint the rowing boat:\nThis was changed:\n  Things, the tags\n    before: “On Hold”\n    now: “Backlog”\n\n✓ ",
    );
  });
});

test("the summary names what each of several answers changed beyond its preview", async () => {
  await withEveryIssue(async (world) => {
    const holdBack = (name: string) => () => {
      const { attributes } = world.things.project(name)!;
      attributes.tags = ["On Hold"];
    };
    const { summary } = await walkThrough(world, [
      NAMES.unmatched,
      holdBack(NAMES.unmatched),
      "Link to",
      NAMES.doubled,
      "record 5",
      holdBack(NAMES.doubled),
      BOARD.yes,
      NAMES.completed,
      "Set the Status",
    ]);
    expect(summary).toContain(`${NAMES.unmatched}:\nThis was changed:`);
    expect(summary).toContain(`${NAMES.doubled}:\n`);
    expect(summary.match(/before: “On Hold”/g)).toHaveLength(2);
  });
});

test("a choice of the agent that was not finished is finished before the list, and the screen says so", async () => {
  await withEveryIssue(async (world) => {
    await leaveUnfinished(world, "project_completed", "--set");
    const { canvas } = await walkThrough(world, []);
    expect(canvas.last).toContain("Finished from an earlier command: ");
    expect(canvas.last).toContain("set the Status");
    expect(canvas.last).not.toMatch(NOT_FOR_THE_OWNER);
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
  });
});

test("an earlier answer that is finished first names what it changed", async () => {
  await withEveryIssue(async (world) => {
    await leaveUnfinished(world, "unmatched_project", "--link");
    const { canvas } = await walkThrough(world, []);
    expect(canvas.last).toContain("Finished from an earlier command: link");
    expect(canvas.last).toContain(
      "   NocoDB, record 1, Project Name\n     before: “Repaint a rowing boat hull”\n     now: “Repaint the rowing boat”",
    );
  });
});

test("a choice that the owner's own line replaced speaks to the owner", async () => {
  await withEveryIssue(async (world) => {
    await leaveUnfinished(world, "project_completed", "--set");
    world.decisions = `## Ignored projects\n- ${ID_OF.completed} | leave it\n`;
    const { canvas } = await walkThrough(world, []);
    expect(canvas.last.replace(/\s+/g, " ")).toContain(
      "The reason is that you have written about it in the decisions file since it was chosen",
    );
  });
});

test("a message that is too long for the list is shown whole with Space", async () => {
  await withEveryIssue(async (world) => {
    await leaveUnfinished(world, "unmatched_project", "--link");
    const size = { columns: 40, rows: 20 };
    const { canvas } = await walkThrough(
      world,
      [SPACE, press("end"), press("pagedown")],
      { size },
    );
    const [board] = boardsOf(canvas);
    expect(board).toContain("…");
    expect(canvas.text.replace(/\s+/g, " ")).toContain(
      "now: “Repaint the rowing boat”",
    );
    const { canvas: after } = await walkThrough(world, [SPACE], { size });
    expect(after.last).toContain("❯ 1");
  });
});

test("an answer in progress is finished when the review is stopped, and the summary has it", async () => {
  await withEveryIssue(async (world) => {
    const script: Reaction[] = [
      NAMES.completed,
      () => {
        world.interfere = async () => canvas.stop();
      },
      "Set the Status",
    ];
    const canvas = new ScriptedCanvas(script);
    const { summary } = await walkThrough(world, [], { canvas });
    expect(canvas.last).toContain("Finishing this answer first");
    expect(summary).toStartWith(
      "✓ Plant the hedge: Status is “Completed: 2026”\nStopped. 1 answer is saved.",
    );
  });
});

test("the words of the code are never on screen", async () => {
  await withEveryIssue(
    async (world) => {
      const names = Object.values(NAMES).filter((one) => one !== NAMES.similar);
      const opened = names.flatMap((name): Reaction[] => [
        name,
        ...Array.from({ length: 6 }, () => press("down")),
        ESCAPE,
      ]);
      const { text } = await walkThrough(world, opened);
      expect(text).not.toMatch(NOT_FOR_THE_OWNER);
    },
    { isUnclear: true },
  );
});

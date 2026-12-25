import { expect, test } from "bun:test";
import {
  openReview,
  type Reaction,
  ScriptedScreen,
  walkThrough,
} from "../../dev/review/scripted-review.ts";
import { fillIn, showIssue } from "../../dev/sync/agent-session.ts";
import {
  ID_OF,
  NAMES,
  openWorldWithEveryIssue,
  refuseWrites,
} from "../../dev/sync/every-issue.ts";
import { project, withWorld, type World } from "../../dev/sync/test-sync.ts";
import { Failure } from "../failure.ts";
import { STOP } from "../prompts/terminal.ts";

const LATER = "Leave it for now";
const NOT_FOR_THE_OWNER = /\b(issues?|candidates?|resolve)\b/i;
const HEADING = /^--- .*---\n\n(.*)$/gm;
const LUTE = project("PLute", "Varnish the lute", { notes: "Two coats." });
const LYRE = project("PLyre", "String the lyre");

async function withEveryIssue(
  work: (world: World) => Promise<void>,
  options: Parameters<typeof openWorldWithEveryIssue>[0] = {},
): Promise<void> {
  const world = await openWorldWithEveryIssue(options);
  try {
    await world.sync();
    await work(world);
  } finally {
    await world.nocodb.close();
  }
}

function skipTo(count: number): Reaction[] {
  return Array.from({ length: count }, () => LATER);
}

function titlesIn(text: string): string[] {
  return Array.from(text.matchAll(HEADING), ([, title]) => title!);
}

function choicesOf(world: World) {
  return world
    .journal()
    .flatMap((entry) =>
      entry.event === "chosen" ? [[entry.resolution, entry.by]] : [],
    );
}

test("Nothing is open: the command says so and exits", async () => {
  await withWorld({ projects: [], records: [] }, async (world) => {
    await world.sync();
    const { shown, left } = await walkThrough(world, [LATER]);
    expect(shown).toEqual([
      "Reading Things and NocoDB...",
      "Nothing is waiting for you.",
    ]);
    expect(left).toHaveLength(1);
  });
});

test("An item is skipped: it stays open for next time, and the review shows every item once", async () => {
  await withEveryIssue(async (world) => {
    const writes = world.writes();
    const { text, left } = await walkThrough(world, skipTo(12));
    expect(titlesIn(text)).toEqual([
      NAMES.ambiguous,
      NAMES.doubled,
      NAMES.invalid,
      NAMES.completed,
      NAMES.unmatched,
      NAMES.conflict,
      NAMES.failing,
      NAMES.merged,
    ]);
    expect(left).toHaveLength(4);
    expect(text).toContain("8 questions are still open.");
    expect(world.writes()).toBe(writes);
    expect(choicesOf(world)).toEqual([]);
    const again = await walkThrough(world, skipTo(12));
    expect(titlesIn(again.text)).toEqual(titlesIn(text));
  });
});

test("The agent left a question: it is shown above the choices, before everything else", async () => {
  await withEveryIssue(async (world) => {
    await world.syncAsAgent();
    const reply = await showIssue(world, "notes_merged");
    const command = reply.split("\n").find((line) => line.includes("--defer"))!;
    await world.resolve(fillIn(command, "Is the ceiling still the plan?"));
    const { text } = await walkThrough(world, skipTo(1));
    expect(titlesIn(text)[0]).toBe(NAMES.merged);
    const [before] = text.split("What do you want to do?");
    expect(before).toContain("The agent asks: Is the ceiling still the plan?");
  });
});

test("an item the owner deferred by hand comes first, with the owner's own words", async () => {
  await withEveryIssue(async (world) => {
    const { issues } = await world.sync();
    const { key } = issues.find(({ kind }) => kind === "project_completed")!;
    world.decisions = `## Deferred issues\n- ${key} | wait for the frost\n`;
    const { text } = await walkThrough(world, [STOP]);
    expect(titlesIn(text)).toEqual([NAMES.completed]);
    expect(text).toContain("You wrote: wait for the frost");
    expect(text).not.toContain("The agent asks");
  });
});

test("The right record was not offered: the owner searches, sees what is overwritten, and links it without giving a reason", async () => {
  const records = [
    { "Project Name": "Ásh  tray", Goal: "Red clay.", Status: "On Deck" },
    { "Project Name": "Varnish a lute", Goal: "", Status: "Backlog" },
  ];
  const options = { projects: [LUTE], records, maxNewThingsProjects: 0 };
  await withWorld(options, async (world) => {
    await world.sync();
    const writes = world.writes();
    const { text } = await walkThrough(world, [
      "Look for another",
      "ASH TR",
      "Ásh",
      async () => {
        expect(world.writes()).toBe(writes);
      },
      "Yes, link them",
      LATER,
    ]);
    expect(text).toContain("       record 1 · On Deck · Goal: Red clay.");
    expect(text).toContain(
      "  NocoDB, record 1, Project Name\n    now: “Ásh tray”\n    then: “Varnish the lute”",
    );
    expect(text).toContain("  NocoDB, record 1, Goal\n    now: “Red clay.”");
    expect(text).toContain('Done: link "Varnish the lute" to record 1');
    const [row] = await world.rows();
    expect(row).toMatchObject({
      "Project Name": "Varnish the lute",
      "Things UUID": LUTE.id,
    });
    expect(
      world.journal().find(({ event }) => event === "chosen"),
    ).toMatchObject({
      by: "person",
      resolution: "link",
      reason: null,
      isPicked: true,
    });
    expect((await world.report()).toLowerCase()).toContain("person");
  });
});

test("Stopping part-way: everything already answered is kept and the rest stays open", async () => {
  await withEveryIssue(async (world) => {
    const { text } = await walkThrough(world, [
      ...skipTo(3),
      "Set the Status",
      "Make a new record",
      STOP,
    ]);
    expect(text).toEndWith(
      "Stopped. 2 answers are saved. 6 questions are still open. Run `prjsync review` to go on.",
    );
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
    expect(await world.row(NAMES.unmatched)).toBeDefined();
    const again = await walkThrough(world, skipTo(9));
    expect(titlesIn(again.text)).toHaveLength(6);
  });
});

test("Linking merges two texts: the merged text is the next item, before any other", async () => {
  await withEveryIssue(async (world) => {
    const { issues } = await world.sync();
    const { key } = issues.find(({ kind }) => kind === "project_completed")!;
    world.decisions = `## Deferred issues\n- ${key} | wait for the frost\n`;
    const { text } = await walkThrough(world, [
      ...skipTo(4),
      "Repaint a rowing boat hull",
      "Yes, link them",
      "Keep the text",
      ...skipTo(9),
    ]);
    expect(titlesIn(text)).toEqual([
      NAMES.completed,
      NAMES.ambiguous,
      NAMES.doubled,
      NAMES.invalid,
      NAMES.unmatched,
      NAMES.unmatched,
      NAMES.conflict,
      NAMES.failing,
      NAMES.merged,
    ]);
  });
});

test("a merged text comes before a deferred item that waits, and leaving it brings the others back in order", async () => {
  await withEveryIssue(async (world) => {
    const { issues } = await world.sync();
    const { text } = await walkThrough(world, [
      ...skipTo(4),
      "Repaint a rowing boat hull",
      async () => {
        const { key } = issues.find(({ kind }) => kind === "uuid_conflict")!;
        world.decisions = `## Deferred issues\n- ${key} | wait\n`;
      },
      "Yes, link them",
      ...skipTo(9),
    ]);
    expect(titlesIn(text).slice(4)).toEqual([
      NAMES.unmatched,
      NAMES.unmatched,
      NAMES.conflict,
      NAMES.failing,
      NAMES.merged,
    ]);
  });
});

test("a failed write is told in the owner's words, and the agent still gets the request", async () => {
  await withEveryIssue(async (world) => {
    const { text } = await walkThrough(
      world,
      [
        () => {
          world.interfere = async (stage, { method }) =>
            stage === "before" && method === "PATCH"
              ? Response.json({ msg: "refused" }, { status: 400 })
              : undefined;
          return Promise.resolve();
        },
        "Try again",
      ],
      { about: NAMES.failing },
    );
    expect(text).toContain(
      "prjsync tried to change this, and it went wrong:\n  NocoDB, record 9, Goal: “New tail.”\n\nNocoDB refused it (HTTP 400). This was not written.",
    );
    expect(text).toContain(
      'Failed: try the failed change for "Mend the kite" again. Nothing was changed for it. NocoDB refused it (HTTP 400).',
    );
    expect(text).not.toMatch(/PATCH|http:/);
    await world.syncAsAgent();
    expect(await showIssue(world, "write_failed")).toContain("PATCH http");
  });
});

test("A write fails: the item stays open, the reason is shown, and the review goes on with the next item", async () => {
  await withEveryIssue(async (world) => {
    world.interfere = async (stage, { method }) =>
      stage === "before" && method === "PATCH"
        ? Response.json({ msg: "refused" }, { status: 400 })
        : undefined;
    const { text } = await walkThrough(world, [
      ...skipTo(3),
      "Set the Status",
      STOP,
    ]);
    expect(text).toContain("Failed: set the Status");
    expect(text).toContain("HTTP 400");
    expect(text).toContain(
      "It stays open, and the next review shows it again.",
    );
    expect(titlesIn(text).at(-1)).toBe(NAMES.unmatched);
    expect(text).toEndWith(
      "Stopped. 8 questions are still open. Run `prjsync review` to go on.",
    );
    refuseWrites(world);
    const again = await walkThrough(world, [
      ...skipTo(3),
      "Set the Status",
      STOP,
    ]);
    expect(titlesIn(again.text)).toContain(NAMES.completed);
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
  });
});

test("the lock is not held while a question is on screen, and a sync in between changes nothing the owner didn't see", async () => {
  await withEveryIssue(async (world) => {
    let locks = 0;
    const { text } = await walkThrough(
      world,
      [
        ...skipTo(3),
        async () => {
          expect(locks).toBe(1);
          await world.sync();
          const row = (await world.row(NAMES.completed))!;
          await world.patch(row.Id, { Status: "Backlog" });
        },
        "Set the Status",
        async () => {
          expect(await world.row(NAMES.completed)).toMatchObject({
            Status: "Backlog",
          });
        },
        "Set the Status",
        STOP,
      ],
      { lock: () => void locks++ },
    );
    expect(text).toContain("This has changed since it was shown");
    expect(text).toContain("Status “Backlog”");
    expect(locks).toBe(3);
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
  });
});

test("an item that was settled in the meantime is not answered again", async () => {
  await withEveryIssue(async (world) => {
    const { text } = await walkThrough(world, [
      ...skipTo(3),
      async () => {
        const row = (await world.row(NAMES.completed))!;
        await world.patch(row.Id, { Status: "Completed: 2026" });
      },
      "Set the Status",
      STOP,
    ]);
    expect(text).toContain("This was settled in the meantime");
    expect(text).toEndWith(
      "Stopped. 7 questions are still open. Run `prjsync review` to go on.",
    );
    expect(choicesOf(world)).toEqual([]);
    expect(titlesIn(text).at(-1)).toBe(NAMES.unmatched);
  });
});

test("a sync that is running refuses the answer, and the same item is shown again", async () => {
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
      [...skipTo(3), "Set the Status", "Set the Status", STOP],
      { lock },
    );
    expect(text).toContain("A sync is running at the moment");
    expect(choicesOf(world)).toEqual([["set-status", "person"]]);
  });
});

test("when a side can't be read, the review says so, reads again and goes on", async () => {
  await withEveryIssue(async (world) => {
    const { text, logged } = await walkThrough(world, [
      ...skipTo(3),
      async () => {
        let isBroken = true;
        world.interfere = async () => {
          if (!isBroken) return undefined;
          isBroken = false;
          return new Response("{}", { status: 400 });
        };
      },
      "Set the Status",
      "Set the Status",
      STOP,
    ]);
    expect(logged).toEqual([expect.stringMatching(/^GET http/)]);
    expect(text).not.toMatch(/GET|http:/);
    expect(text).toContain("The request is in prjsync.log.");
    expect(text).toContain("Reading both sides again...");
    expect(choicesOf(world)).toEqual([["set-status", "person"]]);
  });
});

test("a missing area: not added yet changes nothing, and added since then is written", async () => {
  await withEveryIssue(async (world) => {
    const { text } = await walkThrough(world, [
      ...skipTo(2),
      "I have corrected it",
      LATER,
      STOP,
    ]);
    expect(text).toContain("It is not corrected yet");
    expect(choicesOf(world)).toEqual([]);
    const again = await walkThrough(
      world,
      [() => world.nocodb.addOption("Area", "Nowhere"), "I have corrected it"],
      { about: NAMES.invalid },
    );
    expect(again.text).toContain("1 answer is saved.");
    expect((await world.row(NAMES.invalid))!.Area).toBe("Nowhere");
  });
});

test("ignoring asks once, says where to undo it, and leaves the owner's own lines alone", async () => {
  await withEveryIssue(async (world) => {
    world.decisions = "## Ignored records\n- 99 |   my   own  words\t\n";
    const { text } = await walkThrough(world, [
      ...skipTo(4),
      "Never sync this project",
      "No, go back",
      "Never sync this project",
      async () => {
        expect(world.decisions).not.toContain("Punmatched");
        world.setDecisions(`${world.decisions}- 98 | typed just now\n`);
      },
      "Yes, never ask again",
      STOP,
    ]);
    expect(text).toContain(
      "take its line out of /home/you/prjsync-decisions.md",
    );
    expect(world.decisions).toContain("- 99 |   my   own  words\t\n");
    expect(world.decisions).toContain("- 98 | typed just now\n");
    expect(world.decisions).toContain("Punmatched");
  });
});

test("a record that belongs to another project is refused, with why and what to do", async () => {
  const records = [
    { "Project Name": "Varnish a lute", Status: "Backlog" },
    { "Project Name": LYRE.attributes.title, "Things UUID": LYRE.id },
  ];
  await withWorld({ projects: [LUTE, LYRE], records }, async (world) => {
    await world.sync();
    const { text } = await walkThrough(world, [
      "Look for another",
      "lyre",
      "belongs to “String the lyre”",
      "",
      LATER,
    ]);
    expect(text).toContain(
      "Record 2 “String the lyre” can't be linked: it belongs to “String the lyre”, which is open in Things. If that project is only a double, move it to the Trash in Things,",
    );
    expect(choicesOf(world)).toEqual([]);
    world.things.project("String the lyre")!.attributes.trashed = true;
    const again = await walkThrough(world, [
      "Look for another",
      "lyre",
      "String the lyre",
      "Yes, link them",
    ]);
    expect(again.text).toContain("which is in the Trash in Things");
    const [, row] = await world.rows();
    expect(row).toMatchObject({ "Things UUID": LUTE.id });
  });
});

test("an ignored record is found and marked, and linking it takes its line off the list", async () => {
  const records = [
    { "Project Name": "Varnish a lute", Status: "Backlog" },
    { "Project Name": "Clay bowl", Status: "Backlog" },
  ];
  await withWorld(
    {
      projects: [LUTE],
      records,
      decisions: "## Ignored records\n- 2 | not mine\n- 77 | keep this\n",
    },
    async (world) => {
      await world.sync();
      const { text } = await walkThrough(world, [
        "Look for another",
        "claybowl",
        "on the ignore list",
        "Yes, link them",
        LATER,
      ]);
      expect(text).toContain("Its line is taken out of the decisions file.");
      expect(world.decisions).not.toContain("- 2 |");
      expect(world.decisions).toContain("- 77 | keep this\n");
      expect((await world.rows())[1]).toMatchObject({ "Things UUID": LUTE.id });
    },
  );
});

test("a closed record gets only the UUID, and the screen says so", async () => {
  const records = [
    { "Project Name": "Varnish a lute", Status: "Backlog" },
    { "Project Name": "Clay bowl", Goal: "Blue.", Status: "On Hold" },
  ];
  await withWorld({ projects: [LUTE], records }, async (world) => {
    await world.sync();
    const { text } = await walkThrough(world, [
      "Look for another",
      "clay",
      "Clay bowl",
      "Yes, link them",
    ]);
    expect(text).toContain("so its name and its Goal stay as they are");
    expect((await world.rows())[1]).toMatchObject({
      "Project Name": "Clay bowl",
      Goal: "Blue.",
    });
  });
});

test("A corrected title renames a record: the reply names the record's new name and the one it had", async () => {
  const lute = project("PLute", "", { notes: "Two coats." });
  const records = [
    { "Project Name": "Old lute", Goal: "Two coats.", "Things UUID": lute.id },
  ];
  await withWorld({ projects: [lute], records }, async (world) => {
    await world.sync();
    const { text } = await walkThrough(world, [
      async () => {
        world.things.project("")!.attributes.title = "Varnish the lute";
      },
      "I have corrected it",
    ]);
    expect(text).toContain(
      "This was changed:\n  NocoDB, record 1, Project Name\n    before: “Old lute”\n    now: “Varnish the lute”",
    );
    expect((await world.rows())[0]!["Project Name"]).toBe("Varnish the lute");
  });
});

test("a link that asks nothing names every change afterwards, with the tags it replaced, and one that replaces a note asks first", async () => {
  const lutes = (notes: string) =>
    ["PLute", "PLute2"].map((id) =>
      project(id, "Varnish the lute", { notes, tags: ["On Deck"] }),
    );
  const [empty, held] = ["", "Two coats.\n\nThen wax."];
  const record = { "Project Name": "Varnish the lute", Status: "Backlog" };
  await withWorld(
    { projects: lutes(empty), records: [record] },
    async (world) => {
      await world.sync();
      const { text } = await walkThrough(world, ["Link it to", LATER]);
      expect(text).not.toContain("Yes, link them");
      const [, reply] = text.split("Done: link");
      expect(reply).toContain(
        "This was changed:\n  NocoDB, record 1, Things UUID",
      );
      expect(reply).toContain(
        "  Things, the tags\n    before: “On Deck”\n    now: “Backlog”",
      );
    },
  );
  await withWorld(
    {
      projects: lutes("Two coats."),
      records: [{ ...record, Goal: held }],
    },
    async (world) => {
      await world.sync();
      const { text } = await walkThrough(world, [
        "Link it to",
        "Yes, link them",
        LATER,
      ]);
      const [question, reply] = text.split("Yes, link them");
      expect(question).toContain("  Things, the note\n    now: “Two coats.”");
      expect(question).toContain("  Things, the tags\n    now: “On Deck”");
      expect(reply).toContain("Done: link");
      expect(reply).not.toContain("This was changed:");
    },
  );
});

test("a searched record that changes while the last question is on screen is not linked", async () => {
  const records = [
    { "Project Name": "Varnish a lute", Status: "Backlog" },
    { "Project Name": "Clay bowl", Goal: "Blue.", Status: "Backlog" },
  ];
  const options = { projects: [LUTE], records, maxNewThingsProjects: 0 };
  await withWorld(options, async (world) => {
    await world.sync();
    const { text } = await walkThrough(world, [
      "Look for another",
      "clay",
      "Clay bowl",
      async () => {
        await world.patch(2, { "Project Name": "Glass bowl" });
      },
      "Yes, link them",
      STOP,
    ]);
    expect(text).toContain("  1  Yes, link them\n> 2  No, go back");
    expect(text).toContain("This has changed since it was shown");
    expect(text).toEndWith(
      "Stopped. 1 question is still open. Run `prjsync review` to go on.",
    );
    expect((await world.rows())[1]).toMatchObject({
      "Project Name": "Glass bowl",
      Goal: "Blue.",
    });
    expect(choicesOf(world)).toEqual([]);
  });
});

test("a corrected area writes the area only", async () => {
  await withEveryIssue(async (world) => {
    const { text } = await walkThrough(
      world,
      [
        async () => {
          await world.nocodb.addOption("Area", "Nowhere");
          world.things.project(NAMES.invalid)!.attributes.notes = "Willow.";
        },
        "I have corrected it",
      ],
      { about: NAMES.invalid },
    );
    expect(text).toContain("Area: “Nowhere”");
    const row = (await world.row(NAMES.invalid))!;
    expect(row.Area).toBe("Nowhere");
    expect(row.Goal ?? "").toBe("");
  });
});

test("a choice that the owner's own line replaced speaks to the owner", async () => {
  await withEveryIssue(async (world) => {
    await world.syncAsAgent();
    const reply = await showIssue(world, "project_completed");
    const command = reply.split("\n").find((line) => line.includes("--set"))!;
    await world.killAfterChoosing(fillIn(command, "Things says it is done"));
    world.decisions = `## Ignored projects\n- ${ID_OF.completed} | leave it\n`;
    const { shown } = await walkThrough(world, [STOP]);
    expect(shown[1]).toContain(
      "The reason is that you have written about it in the decisions file since it was chosen",
    );
  });
});

test("a record that is on the ignore list already doesn't go on it", async () => {
  await withEveryIssue(async (world) => {
    world.decisions = "## Ignored records\n- 6 | not that one\n";
    const { text } = await walkThrough(world, ["record 5", "No, go back"], {
      about: NAMES.doubled,
    });
    expect(text).toContain(
      "Record 6 “Bind a second notebook” loses the UUID of this project. It is already on the ignore list, so no project is made for it.",
    );
    expect(text).not.toContain("goes on the ignore list");
  });
});

test("when NocoDB stays away, the review ends with the reason once and says that the earlier answers are saved", async () => {
  await withEveryIssue(async (world) => {
    const script: Reaction[] = [
      ...skipTo(3),
      "Set the Status",
      async () => {
        world.interfere = async () => new Response("{}", { status: 400 });
      },
      "Make a new record",
    ];
    const screen = new ScriptedScreen(script);
    const ended = walkThrough(world, script, { screen });
    await expect(ended).rejects.toThrow(
      /^Reading again went wrong too, so the review stops here\. 1 answer is saved\. Run `prjsync review` to go on\.$/,
    );
    expect(screen.text.match(/HTTP 400/g)).toHaveLength(1);
  });
});

test("a merged text that didn't reach the note is not said to be on both sides, and the next sync writes it", async () => {
  const records = [
    { "Project Name": "Varnish a lute", Goal: "Red.", Status: "Backlog" },
  ];
  await withWorld({ projects: [LUTE], records }, async (world) => {
    await world.sync();
    world.things.ignored = "notes";
    const { text } = await walkThrough(world, [
      "Link it to",
      "Yes, link them",
      STOP,
    ]);
    expect(text).not.toContain("Both now hold this:");
    expect(text).toContain(
      "This is the new text:\n      | Two coats.\n      | \n      | Red.\nThe note in Things does not hold it yet. It holds this:\n      | Two coats.\nThe next sync tries again to write it there.",
    );
    world.things.ignored = null;
    await world.sync();
    expect(world.things.project("Varnish the lute")!.attributes.notes).toBe(
      "Two coats.\n\nRed.",
    );
  });
});

test("a change without a clear end is named as one that may have been made", async () => {
  const records = [{ "Project Name": "Varnish a lute", Status: "Backlog" }];
  await withWorld({ projects: [LUTE], records }, async (world) => {
    await world.sync();
    world.things.ignored = "tags";
    const { text } = await walkThrough(world, ["Make a new record", STOP]);
    expect(text).toContain(
      "This may have been changed:\n  Things, the tags: “Potential Projects”",
    );
    expect(text).not.toContain("This was changed:");
  });
});

test("an earlier answer that is finished first names what it changed", async () => {
  await withEveryIssue(async (world) => {
    await world.syncAsAgent();
    const reply = await showIssue(world, "unmatched_project");
    const command = reply.split("\n").find((line) => line.includes("--link"))!;
    await world.killAfterChoosing(fillIn(command, "It is the same"));
    const { shown } = await walkThrough(world, [STOP]);
    expect(shown[1]).toStartWith("Finished from an earlier command: link");
    expect(shown[1]).toContain(
      "This was changed:\n  NocoDB, record 1, Project Name\n    before: “Repaint a rowing boat hull”\n    now: “Repaint the rowing boat”",
    );
  });
});

test("a merged text can be kept, cut to one side, or typed anew", async () => {
  for (const [script, goal] of [
    [
      ["Keep the text"],
      "White paper, 12 pieces.\n\nHang them from the Ceiling.",
    ],
    [["only what was in the note"], "White paper, 12 pieces."],
    [["only what was in the Goal"], "Hang them from the Ceiling."],
    [["Type a new text", "Twelve white swans"], "Twelve white swans"],
  ] as const)
    await withEveryIssue(
      async (world) => {
        const { text } = await walkThrough(world, [...skipTo(6), ...script]);
        expect(text).toContain("6 questions are still open.");
        expect((await world.row(NAMES.merged))!.Goal).toBe(goal);
        expect(world.things.project(NAMES.merged)!.attributes.notes).toBe(goal);
        const writes = world.writes();
        await world.sync();
        expect(world.writes()).toBe(writes);
      },
      { isFailing: false },
    );
});

test("a typed text with a part of the token is not used", async () => {
  await withEveryIssue(async (world) => {
    const { text } = await walkThrough(world, [
      ...skipTo(7),
      "Type a new text",
      `x ${world.nocodb.token.slice(2, 14)}`,
      "...",
      "",
      STOP,
    ]);
    expect(text).toContain("holds a part of the NocoDB token");
    expect(text).toContain("has no words in it");
    expect(choicesOf(world)).toEqual([]);
  });
});

test("an uncertain creation comes before what waits for it, and naming the project links it", async () => {
  await withEveryIssue(
    async (world) => {
      const { text } = await walkThrough(world, [
        ...skipTo(7),
        "Cross seven rivers",
        "Yes, link them",
        STOP,
      ]);
      expect(text).toContain("8 of 9");
      const made = world.things.project("Cross seven rivers");
      const rows = await world.rows();
      expect(rows.find(({ Id }) => Id === 11)).toMatchObject({
        "Things UUID": made!.id,
      });
      const before = await world.rows();
      await world.sync();
      expect(await world.rows()).toEqual(before);
      expect(world.things.project(NAMES.unclear)).toBeUndefined();
    },
    { isUnclear: true },
  );
});

test("none of the projects is the one: the next sync makes a new one", async () => {
  await withEveryIssue(
    async (world) => {
      await walkThrough(world, [...skipTo(7), "None of them", STOP]);
      expect(choicesOf(world)).toEqual([["none of them", "person"]]);
      await world.sync();
      expect(world.things.project(NAMES.unclear)).toBeDefined();
      expect(world.things.project("Cross seven rivers")).toBeDefined();
    },
    { isUnclear: true },
  );
});

test("the record of an uncertain creation can be ignored", async () => {
  await withEveryIssue(
    async (world) => {
      await walkThrough(world, [
        ...skipTo(7),
        "Never make a project",
        "Yes, never ask again",
        STOP,
      ]);
      expect(world.decisions).toMatch(/## Ignored records\n(?:- .*\n)*- 11/);
      const { issues } = await world.sync();
      expect(issues.map(({ kind }) => kind)).not.toContain("unclear_creation");
      expect(world.things.project(NAMES.unclear)).toBeUndefined();
    },
    { isUnclear: true },
  );
});

test("what waits for an uncertain creation comes after it, with nothing to choose until that is answered", async () => {
  for (const isAnswered of [false, true])
    await withEveryIssue(
      async (world) => {
        await world.insert({
          "Project Name": "Cross eight rivers",
          Status: "On Hold",
        });
        const { text } = await walkThrough(world, [
          ...skipTo(7),
          ...(isAnswered ? ["None of them"] : [LATER]),
          ...skipTo(4),
        ]);
        const [, waiting] = text.split("\nCross seven rivers\n");
        expect(waiting).toBeDefined();
        if (isAnswered) {
          expect(waiting).toContain("Link it to “Cross eight rivers”");
          expect(text).not.toContain("This has to wait.");
        } else {
          expect(waiting).toContain("This has to wait.");
          expect(waiting).toContain("> 1  Leave it for now");
        }
      },
      { isUnclear: true },
    );
});

test("a failure that nothing can be done about here says so, or offers to ignore the record", async () => {
  const records = [
    { "Project Name": "Seven spoons", Status: "Backlog" },
    { "Project Name": "Something done", Status: "Completed: 2025" },
  ];
  await withWorld({ projects: [], records }, async (world) => {
    world.interfere = async (stage, { method }) =>
      stage === "before" && method === "PATCH"
        ? Response.json({ msg: "refused" }, { status: 400 })
        : undefined;
    await world.sync();
    world.interfere = async () => {};
    const { id } = world.things.project("Seven spoons")!;
    await world.patch(2, { "Things UUID": id });
    await world.sync();
    const { text } = await walkThrough(world, [
      "Never make a project",
      "Yes, never ask again",
      LATER,
    ]);
    expect(text).toContain("another record carries its UUID now");
    expect(text).toContain("1 answer is saved. Nothing is waiting for you.");
    const { issues } = await world.sync();
    expect(issues).toEqual([]);
  });
});

test("a choice of the agent that was not finished is finished before the first item, and the screen says so", async () => {
  await withEveryIssue(async (world) => {
    await world.syncAsAgent();
    const reply = await showIssue(world, "project_completed");
    const command = reply.split("\n").find((line) => line.includes("--set"))!;
    await world.killAfterChoosing(fillIn(command, "Things says it is done"));
    const { shown } = await walkThrough(world, [STOP]);
    expect(shown[1]).toContain("set the Status");
    expect(shown[1]).not.toMatch(NOT_FOR_THE_OWNER);
    expect(await world.row(NAMES.completed)).toMatchObject({
      Status: "Completed: 2026",
    });
  });
});

test("the words of the code are never on screen", async () => {
  await withEveryIssue(
    async (world) => {
      const { text } = await walkThrough(world, [
        "Look for another",
        "e",
        "Look with",
        "",
        ...skipTo(9),
      ]);
      expect(text).not.toMatch(NOT_FOR_THE_OWNER);
      expect(text).not.toContain("the owner");
    },
    { isUnclear: true },
  );
});

test("a review that was not loaded can't be used", () => {
  expect(() =>
    openReview({ nocodb: { token: "x".repeat(20) } } as World).next(),
  ).toThrow("not loaded");
});

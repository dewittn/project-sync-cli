import { expect, test } from "bun:test";
import {
  DOWN,
  ESCAPE,
  press,
  type Reaction,
  RETURN,
  ScriptedCanvas,
  SPACE,
  typing,
  UP,
} from "../../dev/review/scripted-canvas.ts";
import {
  choicesOf,
  walkThrough,
  withEveryIssue,
} from "../../dev/review/scripted-review.ts";
import { ID_OF, NAMES } from "../../dev/sync/every-issue.ts";
import { project, withWorld, type World } from "../../dev/sync/test-sync.ts";
import { BOARD } from "./wording.ts";

const LATER = "Leave it for now";
const SEARCH = "Search the other records";
const LUTE = project("PLute", "Varnish the lute", { notes: "Two coats." });
const LYRE = project("PLyre", "String the lyre");
const SIMILAR = { "Project Name": "Varnish a lute", Status: "Backlog" };
const CLAY = { "Project Name": "Clay bowl", Goal: "Blue.", Status: "Backlog" };
const LONG = Array.from({ length: 60 }, (_, index) => `Step ${index + 1}.`);
const SMALL = { columns: 80, rows: 24 };

function searchFor(words: string): Reaction[] {
  return [SEARCH, typing(words)];
}

async function withLute(
  records: object[],
  work: (world: World) => Promise<void>,
  more: object = {},
): Promise<void> {
  const options = {
    projects: [LUTE],
    records: records as Record<string, string>[],
    maxNewThingsProjects: 0,
    ...more,
  };
  await withWorld(options, async (world) => {
    await world.sync();
    await work(world);
  });
}

test("Moving through the candidates: the sides and what would change are drawn anew at every step", async () => {
  await withEveryIssue(async (world) => {
    const seen: string[] = [];
    const look = () => void seen.push(canvas.last);
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      NAMES.ambiguous,
      look,
      DOWN,
      look,
      UP,
      look,
    ]);
    const writes = world.writes();
    await walkThrough(world, [], { canvas });
    const [first, second, again] = seen as [string, string, string];
    expect(first).toContain("NOCODB  record 2");
    expect(first).toContain("+ Low strings.");
    expect(second).toContain("NOCODB  record 3");
    expect(second).toContain("+ High strings.");
    expect(again).toBe(first);
    expect(world.writes()).toBe(writes);
  });
});

test("Nelson Can Link Any Record: the right record was not offered, so it is searched, shown with what it would lose, and linked without a reason", async () => {
  const ash = {
    "Project Name": "Ásh  tray",
    Goal: "Red clay.",
    Status: "On Deck",
  };
  await withLute([ash, SIMILAR], async (world) => {
    const writes = world.writes();
    const { canvas, text } = await walkThrough(world, [
      RETURN,
      ...searchFor("ASH TR"),
      () => {
        expect(world.writes()).toBe(writes);
      },
      "Ásh",
    ]);
    expect(text).toMatch(/- Ásh +tray/);
    expect(text).toContain("+ Varnish the lute");
    expect(canvas.last).toContain("linked to record 1");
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

test("a record that belongs to another project is refused, with why and what to do", async () => {
  const records = [
    SIMILAR,
    { "Project Name": "String the lyre", "Things UUID": LYRE.id },
  ];
  await withLute(
    records,
    async (world) => {
      const { canvas } = await walkThrough(world, [
        RETURN,
        ...searchFor("lyre"),
        RETURN,
        RETURN,
      ]);
      expect(canvas.pointed).toContain("belongs to “String the lyre”");
      expect(canvas.last.replace(/\s+/g, " ")).toContain(
        "Record 2 “String the lyre” can't be linked: it belongs to “String the lyre”, which is open in Things. If that project is only a double, move it to the Trash in Things,",
      );
      expect(choicesOf(world)).toEqual([]);
      world.things.project("String the lyre")!.attributes.trashed = true;
      const again = await walkThrough(world, [
        RETURN,
        ...searchFor("lyre"),
        RETURN,
        BOARD.yes,
      ]);
      expect(again.text).toContain("which is in the Trash in Things");
      expect((await world.rows())[1]).toMatchObject({ "Things UUID": LUTE.id });
    },
    { projects: [LUTE, LYRE] },
  );
});

test("an ignored record is found, and linking it asks once and takes its line off the list", async () => {
  await withLute(
    [SIMILAR, CLAY],
    async (world) => {
      const { text } = await walkThrough(world, [
        RETURN,
        ...searchFor("claybowl"),
        RETURN,
        "Yes",
      ]);
      expect(text).toContain("Link them?");
      expect(text).toContain("Its line is taken out of the decisions file.");
      expect(world.decisions).not.toContain("- 2 |");
      expect(world.decisions).toContain("- 77 | keep this\n");
      expect((await world.rows())[1]).toMatchObject({ "Things UUID": LUTE.id });
    },
    { decisions: "## Ignored records\n- 2 | not mine\n- 77 | keep this\n" },
  );
});

test("a closed record gets only the UUID, and the screen says so and marks nothing else", async () => {
  await withLute([SIMILAR, { ...CLAY, Status: "On Hold" }], async (world) => {
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      RETURN,
      ...searchFor("clay"),
      () => {
        expect(canvas.last).toContain("only the link is written");
        expect(canvas.last).not.toMatch(/ [-+] (Clay|Varnish|Blue)/);
      },
      RETURN,
    ]);
    await walkThrough(world, [], { canvas });
    expect((await world.rows())[1]).toMatchObject({
      "Project Name": "Clay bowl",
      Goal: "Blue.",
      "Things UUID": LUTE.id,
    });
  });
});

test("a link that only renames a record is made without another question, and nothing is told twice", async () => {
  await withLute([SIMILAR], async (world) => {
    const { text, summary } = await walkThrough(world, [RETURN, RETURN]);
    expect(text).toContain("- Varnish a lute");
    expect(text).not.toContain("Link them?");
    expect(summary).toContain("linked to record 1");
    expect(summary).not.toContain("This was changed");
  });
});

test("The Review Names What It Changed: a link that clears another record asks once, with No marked", async () => {
  await withEveryIssue(async (world) => {
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      NAMES.doubled,
      "record 5",
      () => {
        expect(canvas.last).toContain("Link them?");
        expect(canvas.last.replace(/\s+/g, " ")).toContain(
          "Record 6 “Bind a second notebook” loses the UUID of this project and goes on the ignore list, so no project is made for it.",
        );
        expect(canvas.pointed).toContain(BOARD.no);
      },
      RETURN,
      "record 5",
      BOARD.yes,
    ]);
    await walkThrough(world, [], { canvas });
    expect(choicesOf(world)).toEqual(["link by person"]);
    const rows = await world.rows();
    expect(rows[4]).toMatchObject({ "Things UUID": ID_OF.doubled });
    expect(rows[5]!["Things UUID"] ?? "").toBe("");
  });
});

test("a record that is on the ignore list already doesn't go on it", async () => {
  await withEveryIssue(async (world) => {
    world.decisions = "## Ignored records\n- 6 | not that one\n";
    const { text } = await walkThrough(world, [NAMES.doubled]);
    expect(text).toContain(
      "Record 6 “Bind a second notebook” loses the UUID of this project. It is already on the ignore list, so no project is made for it.",
    );
    expect(text).not.toContain("goes on the ignore list");
  });
});

test("A text is too long for the screen: how much is left out is told, and a key shows the whole text", async () => {
  const long = { ...SIMILAR, Goal: LONG.join("\n") };
  await withLute([long], async (world) => {
    const canvas: ScriptedCanvas = new ScriptedCanvas(
      [
        RETURN,
        () => {
          expect(canvas.last).toMatch(/… \+ \d+ more lines/);
          expect(canvas.last).toContain("Space whole text");
          expect(canvas.last).not.toContain("Step 60.");
        },
        SPACE,
        ...Array.from({ length: 80 }, () => DOWN),
        () => expect(canvas.last).toContain("Step 60."),
        ESCAPE,
        () => expect(canvas.last).toContain("❯ 1  Link to Varnish a lute"),
      ],
      SMALL,
    );
    await walkThrough(world, [], { canvas });
    expect(choicesOf(world)).toEqual([]);
  });
});

test("a text that is replaced is asked about once when it isn't shown whole, and not when it is", async () => {
  for (const [rows, isAsked] of [
    [24, true],
    [200, false],
  ] as const) {
    const old = "Lost for good.";
    const records = [
      {
        "Project Name": NAMES.merged,
        "Things UUID": LUTE.id,
        Goal: [...LONG, old].join("\n"),
        Status: "Backlog",
      },
    ];
    await withLute(records, async (world) => {
      const { text } = await walkThrough(
        world,
        [RETURN, "Only the note", ...(isAsked ? [BOARD.yes] : [])],
        { size: { columns: 80, rows } },
      );
      expect(text.includes("Write it? The lines with - are replaced.")).toBe(
        isAsked,
      );
      expect((await world.rows())[0]!.Goal).toBe("Two coats.");
    });
  }
});

test("The data has changed since: a searched record that was renamed meanwhile is not linked, and the question comes back", async () => {
  await withLute([SIMILAR, CLAY], async (world) => {
    const { canvas, summary } = await walkThrough(world, [
      RETURN,
      ...searchFor("clay"),
      () => world.patch(2, { "Project Name": "Glass bowl" }),
      RETURN,
    ]);
    expect(canvas.last).toContain("This has changed since it was shown");
    expect(canvas.pointed).toContain("Varnish the lute");
    expect(summary).toContain("1 question is still open.");
    expect((await world.rows())[1]).toMatchObject({
      "Project Name": "Glass bowl",
      Goal: "Blue.",
    });
    expect(choicesOf(world)).toEqual([]);
  });
});

test("a tag that was set after the question was drawn is named with the one it replaced", async () => {
  await withLute([SIMILAR], async (world) => {
    const { summary } = await walkThrough(world, [
      RETURN,
      () => {
        world.things.project("Varnish the lute")!.attributes.tags = ["On Hold"];
      },
      RETURN,
    ]);
    expect(summary).toContain(
      "This was changed:\n  Things, the tags\n    before: “On Hold”\n    now: “Backlog”",
    );
  });
});

test("A corrected title renames a record: the reply names the record's new name and the one it had", async () => {
  const lute = project("PLute", "", { notes: "Two coats." });
  const records = [
    { "Project Name": "Old lute", Goal: "Two coats.", "Things UUID": lute.id },
  ];
  await withLute(
    records,
    async (world) => {
      const { canvas, summary } = await walkThrough(world, [
        RETURN,
        () => {
          world.things.project("")!.attributes.title = "Varnish the lute";
        },
        "It is corrected",
      ]);
      const named =
        "This was changed:\n  NocoDB, record 1, Project Name\n    before: “Old lute”\n    now: “Varnish the lute”";
      expect(summary).toContain(named);
      expect(canvas.text).not.toContain("+ Varnish");
      expect((await world.rows())[0]!["Project Name"]).toBe("Varnish the lute");
    },
    { projects: [lute] },
  );
});

test("the area in Things is missing in NocoDB: checking again changes nothing until it is added, and then writes the area only", async () => {
  await withEveryIssue(async (world) => {
    const { canvas } = await walkThrough(world, [
      NAMES.invalid,
      "It is corrected",
      NAMES.invalid,
      LATER,
    ]);
    expect(canvas.text).toContain("It is not corrected yet");
    expect(canvas.last).toContain("8 open");
    expect(choicesOf(world)).toEqual([]);
    await walkThrough(world, [
      NAMES.invalid,
      async () => {
        await world.nocodb.addOption("Area", "Nowhere");
        world.things.project(NAMES.invalid)!.attributes.notes = "Willow.";
      },
      "It is corrected",
    ]);
    const row = (await world.row(NAMES.invalid))!;
    expect(row.Area).toBe("Nowhere");
    expect(row.Goal ?? "").toBe("");
  });
});

test("ignoring asks once, says where to undo it, and leaves the owner's own lines alone", async () => {
  await withEveryIssue(async (world) => {
    world.decisions = "## Ignored records\n- 99 |   my   own  words\t\n";
    const { text, canvas } = await walkThrough(world, [
      NAMES.unmatched,
      "Never sync this project",
      BOARD.no,
      "Never sync this project",
      () => {
        expect(world.decisions).not.toContain("Punmatched");
        world.setDecisions(`${world.decisions}- 98 | typed just now\n`);
      },
      BOARD.yes,
    ]);
    expect(text).toContain("Never ask about it again?");
    expect(text).toContain(
      "To undo it, take its line out of prjsync-decisions.md.",
    );
    expect(canvas.last).toContain("never asked again");
    expect(world.decisions).toContain("- 99 |   my   own  words\t\n");
    expect(world.decisions).toContain("- 98 | typed just now\n");
    expect(world.decisions).toContain("Punmatched");
  });
});

test("a merged text can be kept, cut to one side, or typed anew, and the next sync leaves it alone", async () => {
  const [note, goal] = [
    "White paper, 12 pieces.",
    "Hang them from the Ceiling.",
  ];
  for (const [script, text] of [
    [["Keep both"], `${note}\n\n${goal}`],
    [["Only the note"], note],
    [["Only the Goal"], goal],
    [
      ["Type a new text", typing("Twelve white swans"), RETURN],
      "Twelve white swans",
    ],
  ] as [Reaction[], string][])
    await withEveryIssue(
      async (world) => {
        await walkThrough(world, [NAMES.merged, ...script]);
        expect((await world.row(NAMES.merged))!.Goal).toBe(text);
        expect(world.things.project(NAMES.merged)!.attributes.notes).toBe(text);
        const writes = world.writes();
        await world.sync();
        expect(world.writes()).toBe(writes);
      },
      { isFailing: false },
    );
});

test("while a text is typed, Tab shows the whole of both texts, and what was typed stays", async () => {
  const goal = LONG.join("\n");
  await withLute(
    [{ ...SIMILAR, "Things UUID": LUTE.id, Goal: goal }],
    async (world) => {
      const canvas: ScriptedCanvas = new ScriptedCanvas(
        [
          RETURN,
          "Type a new text",
          typing("Three coats"),
          () => {
            expect(canvas.last).toContain("Tab whole text");
            expect(canvas.last).not.toContain("Step 60.");
          },
          press("tab"),
          ...Array.from({ length: 80 }, () => DOWN),
          () => expect(canvas.last).toContain("Step 60."),
          ESCAPE,
          () => expect(canvas.last).toContain("New text  Three coats"),
        ],
        SMALL,
      );
      await walkThrough(world, [], { canvas });
    },
  );
});

test("a typed text with a part of the token, or without words, is not used", async () => {
  await withEveryIssue(async (world) => {
    const secret = world.nocodb.token.slice(2, 14);
    const { text } = await walkThrough(world, [
      NAMES.merged,
      "Type a new text",
      RETURN,
      typing(`x ${secret}`),
      RETURN,
      ESCAPE,
    ]);
    expect(text).toContain("holds a part of the NocoDB token");
    expect(text).toContain("has no words in it");
    expect(choicesOf(world)).toEqual([]);
  });
});

test("a merged text that didn't reach the note is told as one that follows, and the next sync writes it", async () => {
  await withLute([{ ...SIMILAR, Goal: "Red." }], async (world) => {
    world.things.ignored = "notes";
    const { canvas } = await walkThrough(world, [RETURN, RETURN, RETURN]);
    expect(canvas.last).toContain(
      "The note in Things follows with the next sync.",
    );
    world.things.ignored = null;
    await world.sync();
    expect(world.things.project("Varnish the lute")!.attributes.notes).toBe(
      "Two coats.\n\nRed.",
    );
  });
});

test("a change without a clear end is named as one that may have been made", async () => {
  await withLute([SIMILAR], async (world) => {
    world.things.ignored = "tags";
    const { summary } = await walkThrough(world, [RETURN, "Make a new record"]);
    expect(summary).toContain(
      "This may have been changed:\n  Things, the tags: “Potential Projects”",
    );
    expect(summary).not.toContain("This was changed:");
  });
});

test("an uncertain creation: naming the project links it, and the next sync makes no other", async () => {
  await withEveryIssue(
    async (world) => {
      await walkThrough(world, [NAMES.unclear, "Cross seven rivers"]);
      const made = world.things.project("Cross seven rivers");
      const before = await world.rows();
      expect(before.find(({ Id }) => Id === 11)).toMatchObject({
        "Things UUID": made!.id,
      });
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
      await walkThrough(world, [NAMES.unclear, "None of them"]);
      expect(choicesOf(world)).toEqual(["none of them by person"]);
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
        NAMES.unclear,
        "Never make a project",
        BOARD.yes,
      ]);
      expect(world.decisions).toMatch(/## Ignored records\n(?:- .*\n)*- 11/);
      const { issues } = await world.sync();
      expect(issues.map(({ kind }) => kind)).not.toContain("unclear_creation");
      expect(world.things.project(NAMES.unclear)).toBeUndefined();
    },
    { isUnclear: true },
  );
});

test("what waits for an uncertain creation has nothing to choose until that is answered", async () => {
  await withEveryIssue(
    async (world) => {
      await world.insert({
        "Project Name": "Cross eight rivers",
        Status: "On Hold",
      });
      const seen: string[] = [];
      const look = () => void seen.push(canvas.last);
      const canvas: ScriptedCanvas = new ScriptedCanvas([
        "Cross seven rivers",
        look,
        ESCAPE,
        "may be the one",
        "None of them",
        "Cross seven rivers",
        look,
      ]);
      await walkThrough(world, [], { canvas });
      expect(canvas.text).toContain(`waits for “${NAMES.unclear}”`);
      expect(seen[0]).toContain(
        `First answer which project was made for “${NAMES.unclear}”.`,
      );
      expect(seen[0]).toContain("❯ 1  Leave it for now");
      expect(seen[1]).toContain("1  Link to Cross eight rivers");
    },
    { isUnclear: true },
  );
});

test("a failure that nothing can be done about here offers to ignore the record", async () => {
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
    const { text, summary } = await walkThrough(world, [
      RETURN,
      "Never make a project",
      BOARD.yes,
    ]);
    expect(text).toContain("another record carries its UUID now");
    expect(summary).toEndWith("1 answer is saved. Nothing is waiting for you.");
    expect((await world.sync()).issues).toEqual([]);
  });
});

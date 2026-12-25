import { expect, test } from "bun:test";
import {
  commandsIn,
  commandWith,
  fillIn,
  idOfKind,
  showIssue,
} from "../../dev/sync/agent-session.ts";
import {
  ID_OF,
  NAMES,
  OLD_CONFLICT,
  openWorldWithEveryIssue,
  PROJECTS,
} from "../../dev/sync/every-issue.ts";
import { project, type World, withWorld } from "../../dev/sync/test-sync.ts";
import type { IdEntry } from "../sync/issue-ids.ts";
import type { JournalEntry } from "../sync/journal.ts";

const WHY = "The titles name the same thing";
const NOTHING = /^Nothing was changed\. /;

async function withIssues(
  work: (world: World, first: string) => Promise<void>,
  options: Parameters<typeof openWorldWithEveryIssue>[0] = {},
): Promise<void> {
  const world = await openWorldWithEveryIssue(options);
  try {
    await work(world, await world.syncAsAgent());
  } finally {
    await world.nocodb.close();
  }
}

async function choose(
  world: World,
  kind: string,
  option: string,
  about = "",
): Promise<string> {
  const reply = await showIssue(world, kind, about);
  return world.resolve(fillIn(commandWith(reply, option), WHY));
}

async function expectNoChange(
  world: World,
  work: () => Promise<string>,
): Promise<string> {
  const { decisions } = world;
  const writes = world.writes();
  const reply = await work();
  expect(reply).toMatch(NOTHING);
  expect(world.writes()).toBe(writes);
  expect(world.decisions).toBe(decisions);
  return reply;
}

function lastChoice(world: World) {
  const chosen = world
    .journal()
    .findLast(
      (entry): entry is Extract<JournalEntry, { event: "chosen" }> =>
        entry.event === "chosen",
    );
  return chosen!;
}

test("The choice is applied: the reply confirms it in one line and shows the next issue", async () => {
  await withIssues(async (world, first) => {
    const id = first.match(/## Issue (i\d+)/)![1]!;
    const reply = await world.resolve(
      fillIn(commandWith(first, "--defer"), "Which one is it?"),
    );
    expect(reply.split("\n")[0]).toMatch(/^Done: /);
    const [next] = reply.match(/## Issue i\d+/)!;
    expect(next).not.toBe(`## Issue ${id}`);
    expect(commandsIn(reply).length).toBeGreaterThan(0);
  });
});

test("Working through the issues: the reply carries the short reminder and not the full rules", async () => {
  await withIssues(async (world, first) => {
    expect(first).toContain("\n## Rules\n");
    expect(first).not.toContain("Reminder:");
    const reply = await choose(world, "invalid_value", "--defer");
    expect(reply).toContain("\nReminder: ");
    expect(reply).not.toContain("## Rules");
  });
});

test("The record was not offered: nothing changes and the reply lists the allowed commands again", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    const id = idOfKind(world, "unmatched_project");
    for (const record of ["10", "999", "1.0", "01", "x"]) {
      const reply = await expectNoChange(world, () =>
        world.resolve([id, "--link", record, "--reason", WHY]),
      );
      expect(reply).toContain("was not offered for this issue");
      expect(commandsIn(reply)).toEqual(commandsIn(shown));
    }
  });
});

test("Two records for one project: the other loses the UUID, goes on the ignore list, and the next sync creates no project for it", async () => {
  await withIssues(async (world) => {
    const reply = await choose(
      world,
      "ambiguous_match",
      "--link 5",
      "PdoubLed",
    );
    expect(reply).toContain(
      'The UUID was cleared from 6 "Bind a second notebook"',
    );
    expect(reply).toContain("ignore list, so no project is created for it: 6");
    expect(
      (await world.row("Bind a second notebook"))!["Things UUID"],
    ).toBeFalsy();
    expect(world.decisions).toMatch(/## Ignored records\n- 6 \| /);
    expect(await world.report()).toContain('6 "Bind a second notebook"');
    await world.syncAsAgent();
    expect(world.things.project("Bind a second notebook")).toBeUndefined();
  });
});

test("Records passed over: one with the same title goes on the ignore list and gets no project", async () => {
  await withIssues(async (world) => {
    const reply = await choose(world, "ambiguous_match", "--link 3", "Pambig");
    expect(reply).toContain(`created for it: 2 "${NAMES.ambiguous}"`);
    expect(world.decisions).toMatch(/## Ignored records\n- 2 \| /);
    await world.syncAsAgent();
    const projects = world.things.items.filter(
      ({ type, attributes }) =>
        type === "project" && attributes.title === NAMES.ambiguous,
    );
    expect(projects).toHaveLength(1);
    expect((await world.rows()).find(({ Id }) => Id === 2)).toMatchObject({
      "Things UUID": null,
      Goal: "Low strings.",
    });
  });
});

test("Two records with a title of their own: the one that isn't linked goes on the ignore list, is named, and gets no project", async () => {
  for (const twin of [
    "Repaint a rowing boat hull",
    "repaint a rowing-boat HULL!",
  ])
    await withWorld(
      {
        projects: PROJECTS.slice(0, 1),
        records: [
          { "Project Name": NAMES.similar, Goal: "Sand first." },
          { "Project Name": twin, Goal: "Sand last." },
        ],
      },
      async (world) => {
        const first = await world.syncAsAgent();
        expect(first).toContain(`puts 2 "${twin}" on the ignore list`);
        const reply = await world.resolve(
          fillIn(commandWith(first, "--link 1"), WHY),
        );
        expect(reply).toContain(`created for it: 2 "${twin}"`);
        expect(await world.report()).toContain(`created for it: 2 "${twin}"`);
        expect(world.decisions).toMatch(/## Ignored records\n- 2 \| /);
        await world.syncAsAgent();
        expect(world.things.project(twin)).toBeUndefined();
        expect((await world.rows())[1]).toMatchObject({
          "Project Name": twin,
          Goal: "Sand last.",
        });
      },
    );
});

test("After a link, the issue about the merged text shows the record's new name", async () => {
  await withIssues(async (world) => {
    await choose(world, "unmatched_project", "--link 1");
    const shown = await showIssue(world, "notes_merged", "Punmatched");
    expect(shown).toContain(`Record: 1 "${NAMES.unmatched}"`);
    expect(shown).not.toContain(NAMES.similar);
  });
});

test("An issue counts as shown only after its reply was printed", async () => {
  await withIssues(async (world, first) => {
    const args = fillIn(commandWith(first, "--defer"), "Which?");
    world.breakShowing = true;
    await expect(world.resolve(args)).rejects.toThrow("Not printed");
    world.breakShowing = false;
    const shown = world.lines("issue-ids.jsonl") as IdEntry[];
    const ids = shown.filter(({ event }) => event === "shown");
    expect(ids.map(({ id }) => id)).toEqual([args[0]!]);
  });
});

test("The highest id is not given out again after its issue is closed", async () => {
  await withWorld(
    {
      projects: PROJECTS.slice(0, 1),
      records: [{ "Project Name": NAMES.similar }],
    },
    async (world) => {
      const first = await world.syncAsAgent();
      const args = fillIn(commandWith(first, "--create"), WHY);
      await world.resolve(args);
      world.things.items.push(project("Pkite", "Mend the kite"));
      await world.insert({ "Project Name": "Mend the kites" });
      const next = await world.syncAsAgent();
      expect(args[0]).toBe("i1");
      expect(next).toContain("## Issue i2 (");
    },
  );
});

test("Setting a status: the record gets the status that issue proposed, and none can be named", async () => {
  await withIssues(async (world) => {
    await showIssue(world, "project_completed");
    const id = idOfKind(world, "project_completed");
    await expectNoChange(world, () =>
      world.resolve([id, "--set-status=Canceled", "--reason", WHY]),
    );
    await expectNoChange(world, () =>
      world.resolve([id, "--set-status", "--status", "Backlog"]),
    );
    await choose(world, "project_completed", "--set-status");
    expect((await world.row(NAMES.completed))!.Status).toBe("Completed: 2026");
  });
});

test("The issue is closed: nothing changes and the reply shows the current first open issue", async () => {
  await withIssues(async (world, first) => {
    const args = fillIn(commandWith(first, "--defer"), "Which?");
    const next = await world.resolve(args);
    const open = next.match(/## Issue i\d+/)![0];
    for (const id of [args[0]!, "i99", "", "invalid_value:x"]) {
      const reply = await expectNoChange(world, () =>
        world.resolve([id, "--ignore"]),
      );
      expect(reply).toContain(open);
    }
  });
});

test.each([
  ["unmatched_project", ["--create"], "needs a reason"],
  ["unmatched_project", ["--link", "1"], "needs a reason"],
  ["project_completed", ["--set-status"], "needs a reason"],
  ["project_completed", ["--defer"], "has no words after it"],
  ["notes_merged", ["--text"], "has no words after it"],
])("The reason is missing: %s %p", async (kind, args, problem) => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, kind);
    const reply = await expectNoChange(world, () =>
      world.resolve([idOfKind(world, kind), ...args]),
    );
    expect(reply.split("\n")[0]).toContain(problem);
    expect(commandsIn(reply)).toEqual(commandsIn(shown));
  });
});

test("The reason is only the placeholder, or blank: it counts as missing", async () => {
  await withIssues(async (world) => {
    for (const kind of ["unmatched_project", "notes_merged"]) {
      const shown = await showIssue(world, kind);
      for (const command of commandsIn(shown)) {
        if (!command.includes("<")) continue;
        for (const words of ["", "  ", "\n", command.match(/<.*>/)![0]])
          await expectNoChange(world, () =>
            world.resolve(fillIn(command, words)),
          );
      }
    }
  });
});

test("Ignoring needs no reason, and is not raised again", async () => {
  await withIssues(async (world) => {
    await choose(world, "unmatched_project", "--ignore");
    const { issues } = await world.sync();
    expect(issues.map(({ kind }) => kind)).not.toContain("unmatched_project");
    expect(world.decisions).toMatch(/## Ignored projects\n- Punmatched/);
  });
});

test("The agent defers: both are saved for the owner, and the issue is not shown to the agent again", async () => {
  await withIssues(async (world) => {
    const reply = await choose(world, "uuid_conflict", "--defer");
    const id = idOfKind(world, "uuid_conflict");
    expect(reply).not.toContain(`## Issue ${id} `);
    expect(world.decisions).toMatch(
      new RegExp(`- uuid_conflict:\\S+ \\| ${WHY}\n`),
    );
    expect(await world.syncAsAgent()).not.toContain(`## Issue ${id} `);
    await expectNoChange(world, () =>
      world.resolve([id, "--link", "4", "--reason", WHY]),
    );
    expect(await world.report()).toContain(`Question: "${WHY}"`);
  });
});

test("A person can settle a deferred issue, and its line leaves the file again", async () => {
  await withIssues(async (world) => {
    const before = world.decisions;
    await choose(world, "uuid_conflict", "--defer");
    const id = idOfKind(world, "uuid_conflict");
    const args = [id, "--link", "4", "--reason", WHY];
    expect(await world.resolve(args, { by: "person" })).toMatch(/^Done: /);
    expect(lastChoice(world).by).toBe("person");
    expect(world.decisions).toBe(before);
  });
});

test("A deferral of one kind doesn't cover another kind of issue about the same project", async () => {
  await withIssues(async (world) => {
    await choose(world, "ambiguous_match", "--defer", "Pambig");
    await world.patch(2, { "Things UUID": "PgoneAway".padEnd(22, "x") });
    await world.patch(3, { "Project Name": "Something else" });
    const { issues } = await world.sync();
    expect(issues).toContainEqual(
      expect.objectContaining({
        kind: "uuid_conflict",
        project: expect.objectContaining({ title: NAMES.ambiguous }),
      }),
    );
  });
});

const CHANGES: [string, (world: World) => Promise<void> | void, string][] = [
  [
    "a candidate was edited",
    (world) => world.patch(1, { Goal: "Sand twice." }),
    "record 1",
  ],
  [
    "a candidate was taken by another project",
    (world) => world.patch(1, { "Things UUID": ID_OF.untouched }),
    "record 1",
  ],
  ["a candidate is gone", (world) => world.remove(1), "what can be chosen"],
  [
    "there is one more candidate",
    (world) =>
      world.insert({
        "Project Name": "Repaint a rowing boat",
        Status: "Backlog",
      }),
    "what can be chosen",
  ],
  [
    "the note was edited",
    (world) => {
      world.things.project(NAMES.unmatched)!.attributes.notes = "Green.";
    },
    "the project in Things",
  ],
];

test.each(CHANGES)(
  "The issue has changed since it was shown, because %s: nothing changes, and it is shown as it is now",
  async (_name, change, fact) => {
    await withIssues(async (world) => {
      await world.insert({ "Project Name": "Paint the rowing boat" });
      const shown = await showIssue(world, "unmatched_project");
      const args = fillIn(commandWith(shown, "--create"), WHY);
      await change(world);
      const reply = await expectNoChange(world, () => world.resolve(args));
      const [first] = reply.split("\n");
      expect(first).toContain("The issue has changed since it was shown: ");
      expect(first).toContain(fact);
      expect(reply).toContain(`## Issue ${args[0]} (`);
    });
  },
);

test("A changed issue can be settled after it was shown again", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    const args = fillIn(commandWith(shown, "--link 1"), WHY);
    await world.patch(1, { Goal: "Sand twice." });
    expect(await world.resolve(args)).toContain('Goal: "Sand twice."');
    expect(await world.resolve(args)).toMatch(/^Done: /);
  });
});

test("The issue became another kind: the old id is closed, and the new kind has its own", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "ambiguous_match", "Pambig");
    const args = fillIn(commandWith(shown, "--link 2"), WHY);
    await world.patch(2, { "Things UUID": "PgoneAway".padEnd(22, "x") });
    await world.patch(3, { "Project Name": "Something else" });
    const reply = await expectNoChange(world, () => world.resolve(args));
    expect(reply).toContain(`The issue "${args[0]}" is no longer open`);
    expect(idOfKind(world, "uuid_conflict", "Pambig")).not.toBe(args[0]!);
  });
});

test("Issue ids keep their meaning over later syncs, and are never given out again", async () => {
  await withIssues(async (world) => {
    const kinds = ["unmatched_project", "uuid_conflict", "invalid_value"];
    const ids = kinds.map((kind) => idOfKind(world, kind));
    await choose(world, "unmatched_project", "--ignore");
    await world.syncAsAgent();
    await world.sync();
    expect(kinds.slice(1).map((kind) => idOfKind(world, kind))).toEqual(
      ids.slice(1),
    );
    world.decisions = "";
    await world.syncAsAgent();
    const again = idOfKind(world, "unmatched_project");
    expect(ids).not.toContain(again);
    const named = world
      .lines("issue-ids.jsonl")
      .filter((entry) => (entry as { event: string }).event === "named")
      .map((entry) => (entry as { id: string }).id);
    expect(new Set(named).size).toBe(named.length);
  });
});

test("A link carries out the whole pair, and the reply says that the queue has grown", async () => {
  await withIssues(async (world) => {
    const reply = await choose(world, "unmatched_project", "--link 1");
    expect(reply).toContain("The queue has grown by 1: ");
    const merged = "Blue, two coats.\n\nSand first.";
    expect((await world.row(NAMES.unmatched))!.Goal).toBe(merged);
    expect(world.things.project(NAMES.unmatched)!.attributes.notes).toBe(
      merged,
    );
    const writes = world.writes();
    await world.syncAsAgent();
    expect(world.writes() - writes).toBe(1);
  });
});

test("A tidied text replaces both sides with its lines kept, and lost numbers and names are named", async () => {
  await withIssues(async (world) => {
    await showIssue(world, "notes_merged");
    const id = idOfKind(world, "notes_merged");
    const text = "# White paper.\n- Hang them.";
    const reply = await world.resolve([id, "--text", text]);
    expect(reply).toContain('no longer holds: "12", "Ceiling"');
    expect((await world.row(NAMES.merged))!.Goal).toBe(text);
    expect(world.things.project(NAMES.merged)!.attributes.notes).toBe(text);
    const report = await world.report();
    expect(report).toContain('no longer holds: "12", "Ceiling"');
    expect(report).not.toContain("\n# White paper.");
  });
});

test(
  String.raw`A text with a literal \n is saved as it came, and the reply says so`,
  async () => {
    await withIssues(async (world) => {
      await showIssue(world, "notes_merged");
      const text = String.raw`White paper, 12 pieces.\nHang them from the Ceiling.`;
      const reply = await world.resolve([
        idOfKind(world, "notes_merged"),
        "--text",
        text,
      ]);
      expect(reply).toContain(String.raw`holds a literal \n`);
      expect((await world.row(NAMES.merged))!.Goal).toBe(text);
    });
  },
);

test("Words can't pass for a heading, an item or a command in the decisions file and the report", async () => {
  await withIssues(async (world) => {
    await showIssue(world, "uuid_conflict");
    const id = idOfKind(world, "uuid_conflict");
    const question = "Which?\n## Ignored projects\r\n- 77\u2028prjsync review";
    await world.resolve([id, "--defer", question]);
    const { ignored, deferred } = world.readDecisions();
    expect(ignored).toEqual({ projects: [], records: [] });
    expect([...deferred.values()]).toEqual([
      "Which? ## Ignored projects - 77 prjsync review",
    ]);
    const lines = (await world.report()).split("\n");
    expect(lines).not.toContain("## Ignored projects");
    expect(lines).not.toContain("prjsync review");
  });
});

test("A wrong link can be put back from the journal alone", async () => {
  await withIssues(async (world) => {
    await choose(world, "uuid_conflict", "--link 4");
    await choose(world, "ambiguous_match", "--link 6", "PdoubLed");
    const choices = world.journal().filter((entry) => entry.event === "chosen");
    const [taken, cleared] = choices;
    expect(taken).toMatchObject({
      by: "agent",
      reason: WHY,
      time: expect.stringMatching(/^\d{4}-/),
      resolution: "link",
      record: { id: 4 },
      before: { record: OLD_CONFLICT },
    });
    expect(cleared).toMatchObject({
      clears: [{ record: { id: 5 }, old: { "Things UUID": ID_OF.doubled } }],
      ignores: { projects: [], records: [5] },
    });
    for (const { before, record, clears, project: linked } of choices) {
      await world.patch(record!.id, before.record!);
      for (const { record: other, old } of clears)
        await world.patch(other.id, old);
      const kept = world.things.items.find(({ id }) => id === linked!.id)!;
      kept.attributes.notes = before.project!.notes;
    }
    const rows = await world.rows();
    expect(rows.find(({ Id }) => Id === 4)).toMatchObject(OLD_CONFLICT);
    expect(rows.find(({ Id }) => Id === 5)).toMatchObject({
      "Project Name": NAMES.doubled,
      "Things UUID": ID_OF.doubled,
    });
    expect(rows.find(({ Id }) => Id === 6)).toMatchObject({
      "Project Name": "Bind a second notebook",
      "Things UUID": ID_OF.doubled,
    });
  });
});

test("A reason, question or text with eight characters in a row of the token is refused, and not repeated", async () => {
  await withIssues(async (world) => {
    const { token } = world.nocodb;
    const piece = token.slice(5, 13);
    const cases: [string, string][] = [
      ["unmatched_project", "--create"],
      ["unmatched_project", "--defer"],
      ["notes_merged", "--text"],
    ];
    for (const [kind, option] of cases)
      for (const words of [
        `because ${token}`,
        `because ${piece}!`,
        `because ${piece.slice(0, 4)}\n${piece.slice(4)}`,
      ]) {
        const shown = await showIssue(world, kind);
        const reply = await expectNoChange(world, () =>
          world.resolve(fillIn(commandWith(shown, option), words)),
        );
        expect(reply).not.toContain(piece);
      }
    const reply = await expectNoChange(world, () => world.resolve([piece]));
    expect(reply).not.toContain(piece);
    expect([...world.files.values()].join("")).not.toContain(piece);
  });
});

test("The agent's choice failed: it is reported as failed, and then only a deferral is offered", async () => {
  await withIssues(async (world) => {
    const reply = await choose(world, "write_failed", "--retry");
    expect(reply).toMatch(/^Failed: /);
    const id = idOfKind(world, "write_failed");
    const shown = await world.resolve([id]);
    expect(commandsIn(shown)).toEqual([
      `prjsync resolve ${id} --agent --defer "<your question for the owner>"`,
    ]);
    expect(await world.report()).toContain("## Chosen, but not carried out");
  });
});

test("Other items that Things changed are named in the reply and the report", async () => {
  await withWorld(
    {
      projects: [project("Pkite", "Mend the kite", { notes: "New tail." })],
      records: [{ "Project Name": "Mend a kite tail", Goal: "Red." }],
      faults: { answer: { effects: [{ type: "to-do", id: "other" }] } },
    },
    async (world) => {
      const first = await world.syncAsAgent();
      const reply = await world.resolve(
        fillIn(commandWith(first, "--link 1"), WHY),
      );
      expect(reply).toContain("Things changed other items together with");
      expect(await world.report()).toContain(
        "Things changed other items together with",
      );
    },
  );
});

test("It is not certain what was created: the agent is offered only a deferral", async () => {
  await withIssues(
    async (world) => {
      const shown = await showIssue(world, "unclear_creation");
      expect(commandsIn(shown)).toHaveLength(1);
      expect(commandsIn(shown)[0]).toContain("--defer");
      const id = idOfKind(world, "unclear_creation");
      for (const args of [["--ignore"], ["--link", "1", "--reason", WHY]])
        await expectNoChange(world, () => world.resolve([id, ...args]));
    },
    { isUnclear: true },
  );
});

test("A closed record that is linked keeps everything but its UUID", async () => {
  const closed = {
    "Project Name": "Mend the kite",
    Goal: "Red.",
    Status: "Completed: 2025",
    "Things UUID": "PgoneAway".padEnd(22, "x"),
  };
  await withWorld(
    {
      projects: [project("Pkite", "Mend the kite", { notes: "New tail." })],
      records: [closed],
    },
    async (world) => {
      const first = await world.syncAsAgent();
      expect(first).toContain("changes only its UUID");
      await world.resolve(fillIn(commandWith(first, "--link 1"), WHY));
      const [row] = await world.rows();
      expect(row).toMatchObject({
        ...closed,
        "Things UUID": project("Pkite", "").id,
      });
    },
  );
});

test("A record that is edited after the check and before the write keeps the edit, and the choice is reported as failed", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    let isEdited = false;
    world.interfere = async (stage, { method }) => {
      const isChosen = world.journal().some(({ event }) => event === "chosen");
      if (isEdited || !isChosen || stage !== "before" || method !== "GET")
        return;
      isEdited = true;
      await world.patch(1, { Goal: "Sand three times." });
    };
    const reply = await world.resolve(
      fillIn(commandWith(shown, "--link 1"), WHY),
    );
    expect(isEdited).toBe(true);
    expect(reply).toMatch(/^Failed: /);
    expect((await world.rows()).find(({ Id }) => Id === 1)).toMatchObject({
      "Project Name": NAMES.similar,
      Goal: "Sand three times.",
    });
    expect(world.decisions).not.toMatch(/^- /m);
    expect(await world.report()).toContain("## Chosen, but not carried out");
  });
});

test("A project that couldn't be created in Things can be tried again, although the issue has no project", async () => {
  await withWorld(
    {
      projects: [],
      records: [{ "Project Name": "Seven spoons", Status: "Backlog" }],
    },
    async (world) => {
      const { items } = world.things;
      const tag = items.find(
        ({ attributes }) => attributes.title === "Backlog",
      )!;
      tag.attributes.title = "Backlog, renamed";
      const first = await world.syncAsAgent();
      expect(first).toContain(": write_failed\n");
      tag.attributes.title = "Backlog";
      const reply = await world.resolve(
        fillIn(commandWith(first, "--retry"), ""),
      );
      expect(reply).toMatch(/^Done: /);
      expect(world.things.project("Seven spoons")).toBeDefined();
    },
  );
});

const EDITS_WHILE_STOPPED: [
  string,
  string,
  string,
  (world: World) => Promise<void> | void,
][] = [
  [
    "the record was edited",
    "unmatched_project",
    "--link 1",
    (world) => world.patch(1, { Goal: "Sand three times." }),
  ],
  [
    "the note was edited",
    "unmatched_project",
    "--create",
    (world) => {
      world.things.project(NAMES.unmatched)!.attributes.notes = "Green.";
    },
  ],
  [
    "the Status was edited",
    "project_completed",
    "--set-status",
    (world) => world.patch(7, { Status: "Canceled" }),
  ],
  [
    "the merged text was edited",
    "notes_merged",
    "--text",
    (world) => world.patch(8, { Goal: "Something new." }),
  ],
];

test.each(EDITS_WHILE_STOPPED)(
  "A choice was saved, the command was killed, and %s: the next command drops the choice, keeps the edit and says so",
  async (_name, kind, option, change) => {
    for (const how of ["resolve", "sync"])
      await withIssues(async (world) => {
        const shown = await showIssue(world, kind);
        const args = fillIn(commandWith(shown, option), WHY);
        await world.killAfterChoosing(args);
        expect(lastChoice(world).issue.kind).toBe(kind as "notes_merged");
        await change(world);
        const before = await world.rows();
        const writes = world.writes();
        const reply =
          how === "resolve"
            ? await world.resolve(args)
            : await world.syncAsAgent();
        expect(reply).toContain("Not carried out: ");
        if (how === "resolve") {
          expect(world.writes()).toBe(writes);
          expect(await world.rows()).toEqual(before);
        }
        expect(await world.report()).toContain("Not carried out: ");
      });
  },
);

test("A link that fails halfway names and ignores only the records that really lost the UUID", async () => {
  for (const refused of [5, 6])
    await withIssues(async (world) => {
      await world.insert({ "Project Name": NAMES.doubled });
      await world.patch(6, { "Project Name": "Something else" });
      await world.syncAsAgent();
      const shown = await showIssue(world, "ambiguous_match", "PdoubLed");
      world.interfere = async (stage, { method, body }) => {
        const isIt = JSON.stringify(body ?? "").includes(`"Id":${refused}`);
        if (stage === "before" && method === "PATCH" && isIt)
          return Response.json({ msg: "refused" }, { status: 400 });
      };
      const reply = await world.resolve(
        fillIn(commandWith(shown, "--link 5"), WHY),
      );
      const rows = await world.rows();
      const other = rows.find(({ Id }) => Id === 6)!;
      const isCleared = !other["Things UUID"];
      expect(isCleared).toBe(refused === 5);
      expect(reply.includes("The UUID was cleared from 6")).toBe(isCleared);
      expect(/^- 6 \| /m.test(world.decisions)).toBe(isCleared);
      expect(reply).toMatch(refused === 6 ? /^Failed: / : /^(Done|Failed): /);
    });
});

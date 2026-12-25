import { expect, test } from "bun:test";
import {
  commandWith,
  fillIn,
  idOfKind,
  showIssue,
} from "../../dev/sync/agent-session.ts";
import {
  ID_OF,
  NAMES,
  openWorldWithEveryIssue,
} from "../../dev/sync/every-issue.ts";
import { KillSwitch } from "../../dev/sync/kill-switch.ts";
import { project, type World, withWorld } from "../../dev/sync/test-sync.ts";

const WHY = "The titles name the same thing";
const FINISHED = `Finished from an earlier command: link "${NAMES.unmatched}" to record 1 "${NAMES.similar}".`;

async function withIssues(work: (world: World) => Promise<void>) {
  const world = await openWorldWithEveryIssue();
  try {
    await world.syncAsAgent();
    await work(world);
  } finally {
    await world.nocodb.close();
  }
}

async function interrupt(world: World, option: string): Promise<string> {
  const shown = await showIssue(world, "unmatched_project");
  await world.killAfterChoosing(fillIn(commandWith(shown, option), WHY));
  return idOfKind(world, "unmatched_project");
}

test("A refused command that first finished an earlier choice says both", async () => {
  await withIssues(async (world) => {
    await interrupt(world, "--link 1");
    const reply = await world.resolve(["i99", "--ignore"]);
    expect(reply).toStartWith(
      `${FINISHED} This command itself changed nothing. There is no open issue "i99".`,
    );
  });
});

test.each([
  [["--defer", "Is it?"]],
  [["--create", "--reason", WHY]],
  [["--link", "2", "--reason", WHY]],
  [[]],
])(
  "Another choice for an issue whose earlier choice was interrupted, %p: the reply finishes the first and says that the second did nothing",
  async (other: string[]) => {
    await withIssues(async (world) => {
      const id = await interrupt(world, "--link 1");
      const reply = await world.resolve([id, ...other]);
      expect(reply).toStartWith(
        `${FINISHED} This command itself changed nothing. The issue "${id}" is closed.`,
      );
      expect(world.decisions).not.toContain("Is it?");
    });
  },
);

test("A second choice can be carried out after the first was dropped, and the reply says both", async () => {
  await withIssues(async (world) => {
    const id = await interrupt(world, "--link 1");
    await world.patch(1, { Goal: "Sand three times." });
    await world.resolve(["i99"]);
    await world.resolve([id]);
    const reply = await world.resolve([id, "--link", "1", "--reason", WHY]);
    expect(reply).toStartWith("Done: link ");
  });
});

test("One side of a tidied text was written and the other wasn't: the reply and the report name the part that was", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "notes_merged");
    world.things.breakOn = () => "No answer.";
    const id = idOfKind(world, "notes_merged");
    const note = world.things.project(NAMES.merged)!.attributes;
    const old = note.notes;
    world.interfere = async (stage, { method }) => {
      if (stage === "after" && method === "PATCH") note.notes = "Edited.";
    };
    expect(shown).toContain("--text");
    const reply = await world.resolve([id, "--text", "White paper."]);
    const [message] = reply.split("\n");
    expect(message).toStartWith("Failed: replace the merged text");
    expect(message).toContain("Changed all the same: record 8, Goal.");
    expect(message).not.toMatch(/nothing was/i);
    expect(await world.report()).toContain(
      "Changed all the same: record 8, Goal.",
    );
    expect(note.notes).not.toBe(old);
  });
});

test("A failed choice that wrote nothing says so", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "write_failed");
    const reply = await world.resolve(
      fillIn(commandWith(shown, "--retry"), ""),
    );
    expect(reply).toMatch(
      /^Failed: [^\n]+ again\. Nothing was changed for it\. /,
    );
  });
});

test("A record that the owner linked by hand is not reported as created", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    const args = fillIn(commandWith(shown, "--create"), WHY);
    await world.killAtRequest("before", "POST", args);
    const id = world.things.project(NAMES.unmatched)!.id;
    await world.patch(1, { "Things UUID": id });
    const reply = await world.syncAsAgent();
    expect(reply).toContain("Not carried out: create a record");
    expect(reply).toContain("nothing shows that prjsync made it");
    const report = await world.report();
    const [, created] = report.split("## Created in NocoDB\n");
    expect(created).not.toContain(`- record 1 "`);
    expect(report).toContain("## Chosen, but not carried out");
  });
});

test("A record that a killed creation may have made is found again, and the reply doesn't say who made it", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    const args = fillIn(commandWith(shown, "--create"), WHY);
    await world.killAtRequest("after", "POST", args);
    const reply = await world.syncAsAgent();
    expect(reply).toContain(
      "Chosen by an earlier command, and so now: create a record",
    );
    expect(reply).toContain("It is not known who changed this: a new record");
    expect(await world.report()).toContain("## Created in NocoDB");
  });
});

test("The other project of a record is open again since the choice: the link is dropped", async () => {
  await withIssues(async (world) => {
    const outsider = "PoutsideThings".padEnd(22, "x");
    const shown = await showIssue(world, "uuid_conflict");
    const args = fillIn(commandWith(shown, "--link 4"), WHY);
    await world.killAfterChoosing(args);
    const any = world.things.project(NAMES.unmatched)!;
    world.things.items.push({
      ...structuredClone(any),
      id: outsider,
      attributes: { ...any.attributes, title: "Carve a flute" },
    });
    const reply = await world.resolve(args);
    expect(reply).toContain("Not carried out: link");
    const row = (await world.rows()).find(({ Id }) => Id === 4)!;
    expect(row["Things UUID"]).toBe(outsider);
  });
});

test("NocoDB says that it wrote a Status and the record still has the old one: the reply doesn't claim either", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "project_completed");
    world.interfere = async (stage, { method }) => {
      if (stage === "before" && method === "PATCH")
        return Response.json([{ Id: 7 }]);
    };
    const reply = await world.resolve(
      fillIn(commandWith(shown, "--set-status"), WHY),
    );
    const [message] = reply.split("\n");
    expect(message).toStartWith("Failed: set the Status of record 7");
    expect(message).toContain("Not known whether it was changed: record 7, S");
    expect(message).not.toContain("It was written");
    expect(message).not.toContain("Changed all the same");
  });
});

test("The owner has deferred the issue since it was shown: the reply says so", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    const { id } = world.things.project(NAMES.unmatched)!;
    world.decisions = `## Deferred issues\n- unmatched_project:${id} | Later`;
    const reply = await world.resolve(
      fillIn(commandWith(shown, "--link 1"), WHY),
    );
    expect(reply).toMatch(
      /^Nothing was changed\. The issue "i\d+" waits for the owner, who has deferred it/,
    );
  });
});

const UNKNOWN = "It is not known who changed this: ";
const BY_HAND =
  "The reason is that it is already so, and nothing shows that prjsync did it.";
const DOUBLED = "PdoubLed";

type ByHand = [
  name: string,
  kind: string,
  about: string,
  option: string,
  change: (world: World) => Promise<void>,
  part: string,
];

const DONE_BY_HAND: ByHand[] = [
  [
    "makes the link",
    "unmatched_project",
    "",
    "--link 1",
    (world) => world.patch(1, { "Things UUID": project("Punmatched", "").id }),
    "record 1, Things UUID",
  ],
  [
    "sets the Status",
    "project_completed",
    "",
    "--set-status",
    (world) => world.patch(7, { Status: "Completed: 2026" }),
    "record 7, Status",
  ],
  [
    "clears the UUID of the other record",
    "ambiguous_match",
    DOUBLED,
    "--link 5",
    (world) => world.patch(6, { "Things UUID": null }),
    "record 6, Things UUID",
  ],
];

test.each(DONE_BY_HAND)(
  "The owner does it by hand, and %s after a choice was interrupted before it sent anything: it is not reported as done by the choice, and nothing is ignored",
  async (_name, kind, about, option, change) => {
    await withIssues(async (world) => {
      const shown = await showIssue(world, kind, about);
      const args = fillIn(commandWith(shown, option), WHY);
      await world.killAfterChoosing(args);
      await change(world);
      const { decisions } = world;
      const reply = await world.resolve(args);
      expect(reply).toMatch(/^Not carried out: /);
      expect(reply).toContain(`Nothing was changed for it. ${BY_HAND}`);
      expect(reply).not.toContain("The UUID was cleared");
      expect(world.decisions).toBe(decisions);
      const report = await world.report();
      expect(report).toContain(BY_HAND);
      expect(report).not.toContain("## Decided");
    });
  },
);

test.each(DONE_BY_HAND)(
  "The owner %s after the change was sent and before an answer came: the reply and the report say that it is so and that nobody knows who did it",
  async (_name, kind, about, option, change, part) => {
    await withIssues(async (world) => {
      const shown = await showIssue(world, kind, about);
      const args = fillIn(commandWith(shown, option), WHY);
      await world.killAtRequest("before", "PATCH", args);
      await change(world);
      const reply = await world.resolve(args);
      expect(reply).toMatch(/^It is so now: /);
      expect(reply).toContain(`${UNKNOWN}${part}.`);
      expect(reply).not.toContain("The UUID was cleared");
      expect(await world.report()).toContain(`${UNKNOWN}${part}.`);
    });
  },
);

test.each([
  ["both UUIDs", { 5: null, 6: null }],
  ["only the other UUID", { 6: null }],
])(
  "The owner clears %s and defers the issue after a link was interrupted: the link is dropped and no record is ignored",
  async (_name, cleared: Record<string, null>) => {
    await withIssues(async (world) => {
      const shown = await showIssue(world, "ambiguous_match", DOUBLED);
      const args = fillIn(commandWith(shown, "--link 5"), WHY);
      await world.killAfterChoosing(args);
      for (const id of Object.keys(cleared))
        await world.patch(Number(id), { "Things UUID": null });
      world.decisions = `## Deferred issues\n- ambiguous_match:${ID_OF.doubled} | Mine`;
      const { decisions } = world;
      const reply = await world.syncAsAgent();
      expect(reply).toContain("Not carried out: link");
      expect(reply).toContain("Nothing was changed for it. The reason is that");
      expect(reply).not.toContain("The UUID was cleared");
      expect(world.decisions).toBe(decisions);
    });
  },
);

test("A link is dropped after it cleared the UUID of a record: that record is ignored, so it gets no project", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "ambiguous_match", DOUBLED);
    const args = fillIn(commandWith(shown, "--link 6"), WHY);
    let patches = 0;
    const { promise, resolve } = Promise.withResolvers<void>();
    world.interfere = async (stage, { method }) => {
      if (stage !== "before" || method !== "PATCH" || ++patches < 2) return;
      resolve();
      return new Promise(() => {});
    };
    await Promise.race([world.resolve(args), promise]);
    world.interfere = async () => {};
    await world.patch(6, { Goal: "Mine." });
    world.decisions = `## Deferred issues\n- ambiguous_match:${ID_OF.doubled} | Mine`;
    await world.patch(6, { "Things UUID": null });
    const reply = await world.syncAsAgent();
    expect(reply).toContain("Not carried out: link");
    expect(reply).toContain("Changed all the same: record 5, Things UUID.");
    expect(reply).toContain(`The UUID was cleared from 5 "${NAMES.doubled}".`);
    expect(world.decisions).toMatch(/## Ignored records\n- 5 \| /);
  });
});

test("The record was linked and the note then failed: the link counts as done, and the reply says what went wrong", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    const { attributes } = world.things.project(NAMES.unmatched)!;
    world.interfere = async (stage, { method }) => {
      if (stage === "after" && method === "PATCH") attributes.notes = "Edited.";
    };
    const reply = await world.resolve(
      fillIn(commandWith(shown, "--link 1"), WHY),
    );
    expect(reply).toMatch(/^Done: link /);
    expect(reply).toContain("Something else went wrong: ");
    expect(await world.report()).toContain("## Decided");
  });
});

test("The answer to a Status was lost and the record has it: the reply says that it is so, and not who did it", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "project_completed");
    world.interfere = async (stage, { method }) => {
      if (stage === "after" && method === "PATCH")
        return Response.json({ msg: "x" }, { status: 503 });
    };
    const reply = await world.resolve(
      fillIn(commandWith(shown, "--set-status"), WHY),
    );
    expect((await world.row(NAMES.completed))!.Status).toBe("Completed: 2026");
    expect(reply).toMatch(/^It is so now: set the Status /);
    expect(reply).toContain(`${UNKNOWN}record 7, Status.`);
  });
});

test("A link that wrote nothing leaves no merge in the queue, and none in the report", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    world.interfere = async (stage, { method }) => {
      if (stage === "before" && method === "PATCH")
        return Response.json({ msg: "x" }, { status: 503 });
    };
    const reply = await world.resolve(
      fillIn(commandWith(shown, "--link 1"), WHY),
    );
    expect(reply).toMatch(/^Failed: link .* Nothing was changed for it\. /);
    expect(reply.split("\n")[0]).not.toContain("may have been written");
    expect(reply).not.toContain("The queue has grown");
    const report = await world.report();
    expect(report).not.toMatch(
      new RegExp(`notes_merged: "${NAMES.unmatched}"`),
    );
    world.interfere = async () => {};
    expect(await world.syncAsAgent()).not.toContain(
      `notes_merged about "${NAMES.unmatched}"`,
    );
  });
});

test("A choice that is not finished is listed once in the report", async () => {
  await withIssues(async (world) => {
    const id = await interrupt(world, "--link 1");
    const report = await world.report();
    expect(report).toContain(`- ${id}: link for`);
    expect(report).not.toContain(`- ${id} unmatched_project`);
    expect(report).toContain("## Open, and nobody decided");
  });
});

test("Titles that differ in a sign: a record with the letters of the project's title is not ignored, gets no project and is mentioned", async () => {
  await withWorld(
    {
      projects: [project("Pcourse", "C++ course")],
      records: [
        { "Project Name": "C++ course 2026", Goal: "Templates" },
        { "Project Name": "C# course", Goal: "Generics" },
      ],
    },
    async (world) => {
      const first = await world.syncAsAgent();
      expect(first).not.toContain("on the ignore list");
      const { decisions } = world;
      await world.resolve(fillIn(commandWith(first, "--link 1"), WHY));
      expect(world.decisions).toBe(decisions);
      await world.syncAsAgent();
      expect(world.things.project("C# course")).toBeUndefined();
      expect(await world.report()).toContain('record 2 "C# course"');
    },
  );
});

const POINT_AFTER_THE_ID = 10;

test("NocoDB gave the id of the new record before the command was killed: the reply says that the choice is finished", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "unmatched_project");
    const args = fillIn(commandWith(shown, "--create"), WHY);
    const kill = new KillSwitch(POINT_AFTER_THE_ID);
    await Promise.race([world.resolve(args, { kill }), kill.killed.promise]);
    expect(world.journal().at(-1)!.event).toBe("created");
    const reply = await world.syncAsAgent();
    expect(reply).toContain("Finished from an earlier command: create");
    expect(reply).not.toContain(UNKNOWN);
  });
});

test("A record with the letters of the picked one is held back by another open issue: it is ignored all the same, and gets no project after that issue is settled", async () => {
  const twin = "Website-relaunch 2026";
  await withWorld(
    {
      projects: [
        project("Psite", "Website relaunch"),
        project("Pshop", "Website relaunch shop"),
      ],
      records: [
        { "Project Name": "Website relaunch 2026" },
        { "Project Name": twin },
      ],
    },
    async (world) => {
      await world.syncAsAgent();
      const choose = async (about: string, option: string) => {
        const shown = await showIssue(world, "unmatched_project", about);
        return world.resolve(fillIn(commandWith(shown, option), WHY));
      };
      expect(await choose("Psite", "--link 1")).toContain(
        `created for it: 2 "${twin}"`,
      );
      expect(world.decisions).toMatch(/## Ignored records\n- 2 \| /);
      await choose("Pshop", "--create");
      await world.syncAsAgent();
      expect(world.things.project(twin)).toBeUndefined();
    },
  );
});

async function withThreeCarriers(
  work: (world: World, args: string[], third: number) => Promise<void>,
): Promise<void> {
  await withIssues(async (world) => {
    const title = "Bind a third notebook";
    await world.insert({
      "Project Name": title,
      "Things UUID": ID_OF.doubled,
    });
    await world.syncAsAgent();
    const shown = await showIssue(world, "ambiguous_match", DOUBLED);
    const { Id: third } = (await world.row(title))!;
    const args = fillIn(commandWith(shown, "--link 5"), WHY);
    await work(world, args, third as number);
  });
}

test("A link was killed after it cleared one of two UUIDs, and the owner clears the other: the link isn't reported as done, and only the first record is ignored", async () => {
  await withThreeCarriers(async (world, args, third) => {
    await world.killAtRequest("after", "PATCH", args);
    await world.patch(third, { "Things UUID": null });
    const reply = await world.resolve(args);
    expect(reply).toMatch(/^Not carried out: link /);
    expect(reply).toContain(`${UNKNOWN}record 6, Things UUID. ${BY_HAND}`);
    expect(world.decisions).toMatch(/^- 6 \| /m);
    expect(world.decisions).not.toContain(`- ${third} | `);
  });
});

test("The owner clears the second of two UUIDs while a link clears the first: the link isn't reported as done, and only the first record is ignored", async () => {
  await withThreeCarriers(async (world, args, third) => {
    let isCleared = false;
    world.interfere = async (stage, { method }) => {
      if (isCleared || stage !== "after" || method !== "PATCH") return;
      isCleared = true;
      await world.patch(third, { "Things UUID": null });
    };
    const reply = await world.resolve(args);
    expect(isCleared).toBe(true);
    expect(reply).toMatch(/^Failed: link /);
    expect(reply).toContain("Changed all the same: record 6, Things UUID.");
    expect(world.decisions).toMatch(/^- 6 \| /m);
    expect(world.decisions).not.toContain(`- ${third} | `);
  });
});

const POINT_AFTER_THE_NOTE = 8;

test("The owner put the tidied text in the Goal and a killed command put it in the note: the text isn't reported as replaced by the choice", async () => {
  await withIssues(async (world) => {
    const shown = await showIssue(world, "notes_merged");
    const text = "White paper.";
    const args = fillIn(commandWith(shown, "--text"), text);
    await world.killAfterChoosing(args);
    await world.patch(8, { Goal: text });
    const kill = new KillSwitch(POINT_AFTER_THE_NOTE);
    await Promise.race([world.resolve(args, { kill }), kill.killed.promise]);
    expect(kill.passed).toContain("after a write to Things");
    const reply = await world.syncAsAgent();
    expect(reply).toContain("Not carried out: replace the merged text");
    expect(reply).toContain(BY_HAND);
  });
});

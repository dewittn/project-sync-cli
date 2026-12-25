import { expect, test } from "bun:test";
import {
  commandsIn,
  commandWith,
  fillIn,
} from "../../dev/sync/agent-session.ts";
import {
  project,
  type World,
  withWorld as withOpenWorld,
} from "../../dev/sync/test-sync.ts";

const KITE = project("Pkite", "Mend the kite", { notes: "New tail." });
const WORDS = "Precious words.";
const LINKED = {
  "Project Name": "Old kite",
  Goal: "New tail.",
  Status: "Backlog",
  "Things UUID": KITE.id,
};
const CLOSED =
  /^Nothing was changed\. The issue "i1" is no longer open, because what it was about has changed\./;

type Options = Parameters<typeof withOpenWorld>[0] & { fails: string };

async function withFailedWrite(
  { fails, ...options }: Options,
  work: (world: World, args: string[]) => Promise<void>,
): Promise<void> {
  await withOpenWorld({ projects: [KITE], ...options }, async (world) => {
    world.interfere = async (stage, { method }) => {
      if (stage === "before" && method === fails)
        return Response.json({ msg: "refused" }, { status: 400 });
    };
    const reply = await world.syncAsAgent();
    expect(reply).toContain("## Issue i1 (1 of 1): write_failed");
    world.interfere = async () => {};
    await work(world, fillIn(commandWith(reply, "--retry"), ""));
  });
}

async function describe(world: World) {
  const { decisions, things } = world;
  return {
    rows: await world.rows(),
    items: structuredClone(things.items),
    decisions,
  };
}

const CREATED = {
  "Project Name": "mend  the KITE",
  Goal: WORDS,
  Status: "On Deck",
};

test("The owner has added the record by hand, after creating it failed: the retry changes nothing and the reply says that the issue has changed", async () => {
  await withFailedWrite({ records: [], fails: "POST" }, async (world, args) => {
    await world.insert(CREATED);
    const before = await describe(world);
    for (let time = 0; time < 3; time++)
      expect(await world.resolve(args)).toMatch(CLOSED);
    expect(await describe(world)).toEqual(before);
    const report = await world.report();
    expect(report).toContain("## Failed earlier, and no longer open");
    expect(report).not.toContain("## Could not be written");
  });
});

test("The owner moved the UUID to another record after a failed change: no retry touches that record", async () => {
  await withFailedWrite(
    { records: [LINKED], fails: "PATCH" },
    async (world, args) => {
      await world.patch(1, { "Things UUID": null });
      await world.insert({ ...CREATED, "Things UUID": KITE.id });
      const before = await describe(world);
      for (let time = 0; time < 3; time++)
        expect(await world.resolve(args)).toMatch(CLOSED);
      expect(await describe(world)).toEqual(before);
    },
  );
});

test("The owner made the project by hand after creating it in Things failed: the retry links nothing to it", async () => {
  await withOpenWorld(
    {
      projects: [],
      records: [{ "Project Name": "Seven spoons", Goal: WORDS }],
    },
    async (world) => {
      const { items } = world.things;
      const tag = items.find(
        ({ attributes }) => attributes.title === "Backlog",
      )!;
      await world.patch(1, { Status: "Backlog" });
      tag.attributes.title = "Backlog, renamed";
      const first = await world.syncAsAgent();
      const args = fillIn(commandWith(first, "--retry"), "");
      tag.attributes.title = "Backlog";
      items.push(project("Pspoons", "Seven spoons", { notes: "Silver." }));
      const before = await describe(world);
      expect(await world.resolve(args)).toMatch(CLOSED);
      expect(await describe(world)).toEqual(before);
    },
  );
});

test("A retry was saved, the command was killed, and the owner has added the record since: the next command drops the retry", async () => {
  for (const how of ["resolve", "sync"])
    await withFailedWrite(
      { records: [], fails: "POST" },
      async (world, args) => {
        await world.killAfterChoosing(args);
        await world.insert(CREATED);
        const reply =
          how === "resolve"
            ? await world.resolve(args)
            : await world.syncAsAgent();
        expect(reply).toContain("Not carried out: try the failed change for");
        const [row] = await world.rows();
        if (how === "resolve")
          expect(row).toMatchObject({ ...CREATED, "Things UUID": null });
      },
    );
});

test("A retry changes nothing that lasts, and its issue is still open: it counts as a failed choice", async () => {
  await withFailedWrite(
    { records: [LINKED], fails: "PATCH" },
    async (world, args) => {
      let isPutBack = false;
      world.interfere = async (stage, { method }) => {
        const entries = world.journal();
        const isWritten =
          entries.some(({ event }) => event === "chosen") &&
          entries.at(-1)!.event === "result";
        if (isPutBack || !isWritten || method !== "GET" || stage !== "before")
          return;
        isPutBack = true;
        await world.patch(1, { "Project Name": LINKED["Project Name"] });
      };
      const reply = await world.resolve(args);
      expect(isPutBack).toBe(true);
      expect(reply).toMatch(/^Failed: try the failed change .* still open/);
      expect(reply).toContain("## Issue i1 (");
      expect(commandsIn(reply)).toEqual([expect.stringContaining(" --defer ")]);
      expect(await world.resolve(args)).toContain("not one of the choices");
    },
  );
});

test("A failure that a retry can do nothing about offers only a deferral", async () => {
  await withOpenWorld(
    {
      projects: [],
      records: [
        { "Project Name": "Seven spoons", Status: "Backlog" },
        { "Project Name": "Something done", Status: "Completed: 2025" },
      ],
    },
    async (world) => {
      world.interfere = async (stage, { method }) => {
        if (stage === "before" && method === "PATCH")
          return Response.json({ msg: "refused" }, { status: 400 });
      };
      await world.sync();
      world.interfere = async () => {};
      const { id } = world.things.project("Seven spoons")!;
      await world.patch(2, { "Things UUID": id });
      const reply = await world.syncAsAgent();
      expect(reply).toContain("another record carries its UUID now");
      expect(commandsIn(reply)).toEqual([expect.stringContaining(" --defer ")]);
    },
  );
});

test("A record that prjsync created itself, with no clear answer, is still the one a retry finishes", async () => {
  await withOpenWorld({ projects: [KITE], records: [] }, async (world) => {
    world.interfere = async (stage, { method }) => {
      if (stage === "after" && method === "POST")
        return new Response("{}", { status: 500 });
    };
    const first = await world.syncAsAgent();
    world.interfere = async () => {};
    expect(first).toContain("## Issue i1 (1 of 1): write_failed");
    const reply = await world.resolve(
      fillIn(commandWith(first, "--retry"), ""),
    );
    expect(reply).toStartWith("Done: ");
    expect(await world.rows()).toMatchObject([
      { "Project Name": "Mend the kite", "Things UUID": KITE.id },
    ]);
    expect(await world.report()).toContain('- record 1 "Mend the kite"');
  });
});

test("A retry after a sync that left the status tags alone leaves them alone, and is done", async () => {
  await withOpenWorld(
    { projects: [KITE], records: [LINKED] },
    async (world) => {
      world.interfere = async (stage, { method }) => {
        if (stage === "before" && method === "PATCH")
          return Response.json({ msg: "refused" }, { status: 400 });
      };
      const reply = await world.syncAsAgent({ syncsStatus: false });
      world.interfere = async () => {};
      const done = await world.resolve(
        fillIn(commandWith(reply, "--retry"), ""),
      );
      expect(done).toMatch(/^Done: .*No open issue is left/);
      const [kite] = world.things.items.filter(({ id }) => id === KITE.id);
      expect(kite!.attributes.tags ?? []).toEqual([]);
    },
  );
});

test("A retry would do something else than when it was shown, while the project and the record look the same: the issue is shown again", async () => {
  await withFailedWrite(
    { fails: "PATCH", records: [LINKED] },
    async (world, args) => {
      const [kite] = world.things.items.filter(({ id }) => id === KITE.id);
      kite!.attributes.tags = ["On Deck"];
      const writes = world.writes();
      const reply = await world.resolve(args);
      expect(reply).toStartWith(
        "Nothing was changed. The issue has changed since it was shown: what a retry does.",
      );
      expect(world.writes()).toBe(writes);
      expect(await world.resolve(args)).toMatch(/^Done: /);
    },
  );
});

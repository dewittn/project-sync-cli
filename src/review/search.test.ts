import { expect, test } from "bun:test";
import {
  ESCAPE,
  press,
  type Reaction,
  RETURN,
  ScriptedCanvas,
  typing,
} from "../../dev/review/scripted-canvas.ts";
import { choicesOf, walkThrough } from "../../dev/review/scripted-review.ts";
import { project, withWorld, type World } from "../../dev/sync/test-sync.ts";

const SEARCH = "Search the other records";
const LUTE = project("PLute", "Varnish the lute", { notes: "Two coats." });
const SIMILAR = { "Project Name": "Varnish a lute", Status: "Backlog" };
const CLAY = { "Project Name": "Clay bowl", Goal: "Blue.", Status: "Backlog" };

async function withLute(
  records: Record<string, string>[],
  work: (world: World) => Promise<void>,
): Promise<void> {
  const options = { projects: [LUTE], records, maxNewThingsProjects: 0 };
  await withWorld(options, async (world) => {
    await world.sync();
    await work(world);
  });
}

test("the search lists the most similar records first, narrows while typing, and says when nothing fits", async () => {
  const records = [
    CLAY,
    SIMILAR,
    ...Array.from({ length: 12 }, (_, index) => ({
      "Project Name": `Clay cup ${index + 1}`,
      Status: "Backlog",
    })),
  ];
  await withLute(records, async (world) => {
    const seen: string[][] = [];
    const look = () => void seen.push(canvas.labels);
    const canvas: ScriptedCanvas = new ScriptedCanvas([
      RETURN,
      SEARCH,
      look,
      typing("clay"),
      look,
      typing(" bowl"),
      look,
      typing("xx"),
      look,
      RETURN,
    ]);
    await walkThrough(world, [], { canvas });
    const [all, clay, bowl, none] = seen as [
      string[],
      string[],
      string[],
      string[],
    ];
    expect(all[0]).toStartWith("Varnish a lute");
    expect(clay).toHaveLength(9);
    expect(canvas.text).toContain("9 of 13. Type more to see others.");
    expect(bowl).toEqual(["Clay bowl  record 1, Backlog"]);
    expect(none).toEqual([]);
    expect(canvas.last).toContain("No record has that in its name.");
    expect(choicesOf(world)).toEqual([]);
  });
});

test("a record is found by its number, by a part of its name, and however its name is written", async () => {
  await withLute([SIMILAR, CLAY], async (world) => {
    for (const words of ["2", "bowl", "CLAY", "clay-bowl", "claybowl"]) {
      const script: Reaction[] = [RETURN, SEARCH, typing(words)];
      const { canvas } = await walkThrough(world, script);
      expect({ words, found: canvas.labels }).toEqual({
        words,
        found: ["Clay bowl  record 2, Backlog"],
      });
    }
  });
});

test("a record that holds a part of the token ends the review before anything is shown, and the reason doesn't hold it", async () => {
  await withLute([SIMILAR], async (world) => {
    const piece = world.nocodb.token.slice(4, 16);
    await world.insert({ "Project Name": `Clay ${piece}`, Status: "On Hold" });
    const canvas = new ScriptedCanvas([]);
    const ended = await walkThrough(world, [], { canvas }).catch(String);
    const reason = typeof ended === "string" ? ended : ended.summary;
    expect(reason).toContain("The record 2 in NocoDB holds a part of the");
    expect(reason + canvas.text).not.toContain(piece);
  });
});

test("A text is too long for the screen: in the search, Tab shows the whole text and Esc goes back to it", async () => {
  await withLute([SIMILAR, CLAY], async (world) => {
    const lines = Array.from({ length: 30 }, (_, line) => `Line ${line + 1}.`);
    world.things.project("Varnish the lute")!.attributes.notes =
      lines.join("\n");
    await world.sync();
    const canvas: ScriptedCanvas = new ScriptedCanvas(
      [
        RETURN,
        SEARCH,
        typing("clay"),
        () => {
          expect(canvas.last).toContain("Tab whole text");
          expect(canvas.last).not.toContain("+ Line 30.");
        },
        press("tab"),
        press("pagedown"),
        press("pagedown"),
        () => expect(canvas.last).toContain("Line 30."),
        ESCAPE,
        () => expect(canvas.last).toContain("Record  clay"),
      ],
      { columns: 100, rows: 24 },
    );
    await walkThrough(world, [], { canvas });
  });
});

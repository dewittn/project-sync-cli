import { expect, test } from "bun:test";
import { withFakeFiles } from "../../dev/things/test-support.ts";
import { checkCall, NEW_PROJECT_ID } from "./allowed-calls.ts";
import { McpSession } from "./mcp-session.ts";

const ID = "ScnExactMatchqWeRtYuP1";
const update = (attributes: object) => ({
  type: "project",
  operation: "update",
  id: ID,
  attributes,
});
const create = (attributes: object) => ({
  type: "project",
  operation: "create",
  attributes,
});
const TAGS = update({ tags: ["Backlog"] });

test.each<[string, object]>([
  ["FindItems", { types: ["project"] }],
  ["CreateOrUpdateItems", { items: [TAGS] }],
  ["CreateOrUpdateItems", { items: [update({ notes: "" })] }],
  ["CreateOrUpdateItems", { items: [create({ title: "New" })] }],
  [
    "CreateOrUpdateItems",
    { items: [{ ...create({ title: "New" }), id: NEW_PROJECT_ID }] },
  ],
  [
    "CreateOrUpdateItems",
    {
      items: [
        create({
          title: "New",
          notes: "a",
          "area-id": "b",
          when: "someday",
          tags: ["Backlog"],
        }),
      ],
    },
  ],
])("allows %s with %j", (tool, args) => {
  expect(() => checkCall(tool, args)).not.toThrow();
});

const CHANGE = "CreateOrUpdateItems";
const FORBIDDEN: [string, unknown][] = [
  ["DeleteItems", { ids: [ID] }],
  ["GetListContents", {}],
  ["finditems", {}],
  ["", {}],
  [CHANGE, undefined],
  [CHANGE, {}],
  [CHANGE, { items: TAGS }],
  [CHANGE, { items: [] }],
  [CHANGE, { items: [TAGS, TAGS] }],
  [CHANGE, { items: [null] }],
  [CHANGE, { items: [[TAGS]] }],
  [CHANGE, { items: [TAGS], dryRun: true }],
  [CHANGE, { items: [TAGS], other: 1 }],
  [CHANGE, { items: [{ ...TAGS, type: "to-do" }] }],
  [CHANGE, { items: [{ ...TAGS, type: "area" }] }],
  [CHANGE, { items: [{ ...TAGS, type: "tag" }] }],
  [CHANGE, { items: [{ ...TAGS, type: undefined }] }],
  [CHANGE, { items: [{ ...TAGS, operation: "delete" }] }],
  [CHANGE, { items: [{ ...TAGS, operation: undefined }] }],
  [CHANGE, { items: [{ ...TAGS, id: undefined }] }],
  [CHANGE, { items: [{ ...TAGS, id: " " }] }],
  [CHANGE, { items: [{ ...TAGS, extra: 1 }] }],
  [CHANGE, { items: [{ ...TAGS, attributes: undefined }] }],
  [CHANGE, { items: [update({})] }],
  [CHANGE, { items: [update({ tags: ["a"], notes: "b" })] }],
  [CHANGE, { items: [update({ title: "New" })] }],
  [CHANGE, { items: [update({ completed: true })] }],
  [CHANGE, { items: [update({ trashed: true })] }],
  [CHANGE, { items: [update({ "add-tags": ["a"] })] }],
  [CHANGE, { items: [update({ "append-notes": "a" })] }],
  [CHANGE, { items: [update({ "area-id": "a" })] }],
  [CHANGE, { items: [update({ constructor: "a" })] }],
  [CHANGE, { items: [update({ tags: "Backlog" })] }],
  [CHANGE, { items: [update({ tags: [1] })] }],
  [CHANGE, { items: [update({ notes: 1 })] }],
  [CHANGE, { items: [create({})] }],
  [CHANGE, { items: [create({ title: " " })] }],
  [CHANGE, { items: [create({ title: "a", when: "evening" })] }],
  [CHANGE, { items: [create({ title: "a", when: "2027-01-01" })] }],
  [CHANGE, { items: [create({ title: "a", items: [] })] }],
  [CHANGE, { items: [create({ title: "a", repeat: {} })] }],
  [CHANGE, { items: [create({ title: "a", completed: true })] }],
  [CHANGE, { items: [create({ title: "a", deadline: "2027-01-01" })] }],
  [CHANGE, { items: [{ ...create({ title: "a" }), id: "own" }] }],
];

test("every other call is refused and never reaches the server", async () => {
  await withFakeFiles({}, async ({ fake, received }) => {
    const session = await McpSession.open({ fake });
    try {
      await session.callTool("FindItems", { types: ["area"] });
      for (const [tool, args] of FORBIDDEN) {
        await expect(
          session.callTool(tool, args as Record<string, unknown>),
        ).rejects.toThrow(/refused a call.*Nothing was sent/);
      }
      const disguised = {
        items: [TAGS],
        toJSON: () => ({ items: [TAGS, TAGS] }),
      };
      await expect(session.callTool(CHANGE, disguised)).rejects.toThrow(
        "exactly one project",
      );
      await session.callTool("FindItems", { types: ["tag"] });
      expect(await received()).toEqual([
        { name: "FindItems", arguments: { types: ["area"] } },
        { name: "FindItems", arguments: { types: ["tag"] } },
      ]);
    } finally {
      await session.close();
    }
  });
});

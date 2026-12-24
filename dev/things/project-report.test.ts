import { expect, test } from "bun:test";
import { THINGS_CASES } from "../scenarios/scenarios.ts";
import type { FakeThingsData } from "./fake-data.ts";
import type { ThingsItem } from "./find-items-client.ts";
import type { McpSession } from "./mcp-session.ts";
import { reportProjects } from "./project-report.ts";
import { withFakeThings } from "./test-support.ts";

function itemOfCase(data: FakeThingsData, name: string): ThingsItem {
  const { project } = THINGS_CASES.find((entry) => entry.name === name)!;
  return data.items.find(({ id }) => id === project.id)!;
}

test("counts the projects and picks a sample with every field", async () => {
  await withFakeThings({ pageSize: 2 }, async ({ session }) => {
    const { counts, sample, unknownFields } = await reportProjects(session);
    expect(counts).toEqual({
      open: 9,
      repeating: 1,
      trashed: 1,
      completed: 1,
      canceled: 1,
    });
    expect(unknownFields).toBeEmpty();
    expect(sample).toMatchObject({ areaName: "Personal", status: "completed" });
    expect(sample!.project.attributes).toContainKeys([
      "title",
      "notes",
      "tags",
      "area-id",
      "completion-date",
    ]);
  });
});

test.each([
  ["title", "no area", "title"],
  ["completion-date", "completed", "completion-date"],
])("stops and names %s when a project lacks it", async (_, caseName, field) => {
  const change = (data: FakeThingsData) =>
    delete itemOfCase(data, caseName).attributes[field];
  await withFakeThings({ change }, async ({ session }) => {
    await expect(reportProjects(session)).rejects.toThrow(
      `lacks the field "${field}"`,
    );
  });
});

test.each(["notes", "tags", "area-id"])(
  "stops and names %s when no project has it",
  async (field) => {
    const change = (data: FakeThingsData) =>
      data.items.forEach(({ attributes }) => delete attributes[field]);
    await withFakeThings({ change }, async ({ session }) => {
      await expect(reportProjects(session)).rejects.toThrow(
        `has the field "${field}"`,
      );
    });
  },
);

test("lists a field it does not know and goes on", async () => {
  const change = (data: FakeThingsData) => {
    itemOfCase(data, "in Someday").attributes.color = "blue";
  };
  await withFakeThings({ change }, async ({ session }) => {
    const { counts, unknownFields } = await reportProjects(session);
    expect(unknownFields).toEqual(["color"]);
    expect(counts.open).toBe(9);
  });
});

test.each([
  ["completed", { "completion-date": "yesterday" }],
  ["completed", { "completion-date": "" }],
  ["completed", { "completion-date": "2026-02-30T10:00:00Z" }],
  ["completed", { "completion-date": "2026-02-03" }],
  ["no area", { "creation-date": "soon" }],
  ["no area", { "modification-date": "2026-13-01T00:00:00Z" }],
  ["no area", { deadline: "2026-02-30" }],
  ["no area", { when: "later" }],
  ["repeating", { repeat: {} }],
  ["repeating", { repeat: { every: 1, unit: "decade" } }],
])("stops at the %s project with %j", async (caseName, attributes) => {
  const change = (data: FakeThingsData) =>
    Object.assign(itemOfCase(data, caseName).attributes, attributes);
  await withFakeThings({ change }, async ({ session }) => {
    await expect(reportProjects(session)).rejects.toThrow(
      `The field "${Object.keys(attributes)[0]}"`,
    );
  });
});

test("accepts every valid form of the dates", async () => {
  const change = (data: FakeThingsData) => {
    Object.assign(itemOfCase(data, "completed").attributes, {
      "completion-date": "2024-02-29T23:59:59.123+02:00",
      deadline: "2026-05-01",
      when: "2026-05-01@09:30",
    });
    itemOfCase(data, "in Someday").attributes.when = "evening";
  };
  await withFakeThings({ change }, async ({ session }) => {
    expect((await reportProjects(session)).counts.completed).toBe(1);
  });
});

test.each([
  ['{"type":"to-do","id":"a","attributes":{"title":"x"}}', "type"],
  ['{"type":"project","id":"","attributes":{"title":"x"}}', "id"],
])("stops at the project %s", async (item, field) => {
  const items = [JSON.parse(item)];
  const session = {
    callTool: async (_: string, { types }: { types: string[] }) => ({
      items: types.includes("project") ? items : [],
    }),
  } as unknown as McpSession;
  await expect(reportProjects(session)).rejects.toThrow(`"${field}"`);
});

test.each([
  [{ tags: "Backlog" }, 'The field "tags"'],
  [{ "area-id": "nowhere" }, 'The "area-id"'],
  [
    { "completion-date": "2026-01-01T00:00:00Z" },
    'came back as open but has the field "completion-date"',
  ],
])("stops at the unexpected attributes %j", async (attributes, message) => {
  const change = (data: FakeThingsData) =>
    Object.assign(itemOfCase(data, "in Someday").attributes, attributes);
  await withFakeThings({ change }, async ({ session }) => {
    await expect(reportProjects(session)).rejects.toThrow(message);
  });
});

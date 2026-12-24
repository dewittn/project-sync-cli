import { expect, test } from "bun:test";
import { join } from "node:path";
import type { TableDefinitions } from "../definitions/definitions.ts";
import { withScratchDir } from "../scratch-dir.ts";
import { loadDefinitions, loadExport, toMirrorRecords } from "./records.ts";

const DEFINITIONS: TableDefinitions = {
  source: "test",
  table: "Projects",
  fields: [
    { title: "Name", type: "SingleLineText" },
    {
      title: "Area",
      type: "MultiSelect",
      options: [{ title: "Personal" }, { title: "Authoring" }],
    },
    { title: "Created", type: "CreatedTime" },
  ],
};

test("keeps values, and leaves out nulls and fields NocoDB sets", () => {
  const records = [
    { Name: "Birdhouse", Area: "Personal,Authoring", Created: "2026-01-01" },
    { Name: "", Area: null },
  ];
  expect(toMirrorRecords(records, DEFINITIONS)).toEqual([
    { Name: "Birdhouse", Area: "Personal,Authoring" },
    { Name: "" },
  ]);
});

test("names a field or option the definitions lack, without showing the value", () => {
  expect(() => toMirrorRecords([{ Color: "red" }], DEFINITIONS)).toThrow(
    'Record 1 has the field "Color"',
  );
  expect(() =>
    toMirrorRecords([{ Area: "Personal,Secret" }], DEFINITIONS),
  ).toThrow(/^Record 1 has a value in "Area" that/);
});

test.each(["not json", "{}", "[]"])(
  "names the export file when it holds %p",
  async (text) => {
    await withScratchDir(async (dir) => {
      const file = join(dir, "export.json");
      await Bun.write(file, text);
      await expect(loadExport(file, DEFINITIONS)).rejects.toThrow(file);
    });
  },
);

test("names the definitions file when it is missing", async () => {
  await expect(loadDefinitions("/nowhere/definitions.json")).rejects.toThrow(
    "/nowhere/definitions.json",
  );
});

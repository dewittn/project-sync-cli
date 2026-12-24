import { expect, test } from "bun:test";
import {
  checkDefinitions,
  hasSameFields,
  toDefinitions,
} from "./definitions.ts";

const TABLE = {
  title: "Projects",
  columns: [
    { title: "Id", uidt: "ID", system: false },
    { title: "nc_order", uidt: "Order", system: true },
    { title: "Name", uidt: "SingleLineText", pv: true },
    {
      title: "Status",
      uidt: "SingleSelect",
      colOptions: {
        options: [
          { title: "Later", color: "#fff", order: 2 },
          { title: "Now", color: null, order: 1 },
        ],
      },
    },
  ],
};

test("keeps the names, types and ordered options, and leaves system fields out", () => {
  expect(toDefinitions(TABLE, "test")).toEqual({
    source: "test",
    table: "Projects",
    fields: [
      { title: "Id", type: "ID" },
      { title: "Name", type: "SingleLineText", isDisplayValue: true },
      {
        title: "Status",
        type: "SingleSelect",
        options: [{ title: "Now" }, { title: "Later", color: "#fff" }],
      },
    ],
  });
});

test("compares fields without their option colors", () => {
  const field = { title: "Status", type: "SingleSelect" };
  const withOptions = (options: object[]) =>
    ({
      source: "",
      table: "Projects",
      fields: [{ ...field, options }],
    }) as never;
  expect(
    hasSameFields(
      withOptions([{ title: "Now" }]),
      withOptions([{ title: "Now", color: "#fff" }]),
    ),
  ).toBeTrue();
  expect(
    hasSameFields(
      withOptions([{ title: "Now" }]),
      withOptions([{ title: "Later" }]),
    ),
  ).toBeFalse();
});

test.each([
  [{}, 'lacks "title"'],
  [{ title: "Projects" }, 'lacks "columns"'],
  [{ title: "Tasks", columns: [] }, 'for the table "Tasks"'],
])("refuses the table %j", (table, message) => {
  expect(() => toDefinitions(table, "test")).toThrow(message);
});

test.each([
  [[], "list no fields"],
  [[{ title: "Name" }], "lacks its title or its type"],
  [[{ title: "Tasks", type: "Links" }], 'The field "Tasks" has the type Links'],
  [
    [{ title: "Area", type: "MultiSelect" }],
    'The field "Area" lacks its select options',
  ],
])("refuses the fields %j", (fields, message) => {
  expect(() =>
    checkDefinitions({ source: "", table: "Projects", fields }),
  ).toThrow(message);
});

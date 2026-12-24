import { expect, test } from "bun:test";
import { Token } from "../nocodb/token.ts";
import type { Config } from "./config.ts";
import { givenValue, resolveSettings } from "./settings.ts";

const CONFIG: Config = {
  nocodbUrl: "file-url",
  nocodbToken: new Token("file-token"),
  tableId: "file-table",
  fieldMappings: { Goal: "notes" },
  otherKeys: {},
};
const ENVIRONMENT = {
  PRJSYNC_NOCODB_URL: "variable-url",
  PRJSYNC_NOCODB_TOKEN: "variable-token",
  PRJSYNC_TABLE_ID: "variable-table",
};
const FLAGS = {
  "nocodb-url": "flag-url",
  "nocodb-token": "flag-token",
  "table-id": "flag-table",
};

test.each([
  ["flag", FLAGS, ENVIRONMENT],
  ["variable", {}, ENVIRONMENT],
  ["file", {}, {}],
])("the %s wins over what comes after it", (source, flags, environment) => {
  const settings = resolveSettings(flags, environment, CONFIG);
  expect(settings.nocodbUrl).toBe(`${source}-url`);
  expect(settings.nocodbToken?.reveal()).toBe(`${source}-token`);
  expect(settings.tableId).toBe(`${source}-table`);
  expect(settings.fieldMappings).toEqual({ Goal: "notes" });
});

test("the home folder is taken from the flag, then the variable, then left open", () => {
  const environment = { PRJSYNC_HOME: "/variable" };
  expect(givenValue("home", { home: "/flag" }, environment)).toBe("/flag");
  expect(givenValue("home", {}, environment)).toBe("/variable");
  expect(givenValue("home", {}, {})).toBeUndefined();
});

test("a flag or variable that is given but empty is an error", () => {
  expect(() => givenValue("home", { home: "" }, {})).toThrow("--home is given");
  expect(() => givenValue("home", {}, { PRJSYNC_HOME: "" })).toThrow(
    "PRJSYNC_HOME is given",
  );
});

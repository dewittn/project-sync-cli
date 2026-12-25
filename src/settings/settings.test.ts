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
  PRJSYNC_NOCODB_URL: "env-url",
  PRJSYNC_NOCODB_TOKEN: "env-token",
  PRJSYNC_TABLE_ID: "env-table",
};
const FLAGS = {
  "nocodb-url": "flag-url",
  "nocodb-token": "flag-token",
  "table-id": "flag-table",
};

test.each([
  ["flag", FLAGS, ENVIRONMENT],
  ["env", {}, ENVIRONMENT],
  ["file", {}, {}],
])("the %s wins over what comes after it", (source, flags, environment) => {
  const settings = resolveSettings(flags, environment, CONFIG);
  expect(settings.nocodbUrl).toBe(`${source}-url`);
  expect(settings.nocodbToken?.reveal()).toBe(`${source}-token`);
  expect(settings.tableId).toBe(`${source}-table`);
  expect(settings.fieldMappings).toEqual({ Goal: "notes" });
});

test("a setting that holds the token stops every command, wherever it comes from", () => {
  const token = "Zq8Lm3Xv7Tn2";
  const flags = { "nocodb-token": token };
  const refused = (work: () => unknown, name: string) => {
    expect(work).toThrow(`The ${name} holds the token`);
    expect(work).not.toThrow(token);
  };
  refused(
    () => resolveSettings({ ...flags, "table-id": token }, {}, CONFIG),
    "table ID",
  );
  refused(
    () => resolveSettings(flags, { PRJSYNC_NOCODB_URL: token }, CONFIG),
    "NocoDB address",
  );
  refused(
    () => resolveSettings(flags, {}, { ...CONFIG, projectName: token }),
    "base name",
  );
  refused(
    () =>
      resolveSettings(flags, {}, { ...CONFIG, decisionsFolder: `/${token}` }),
    "decisions folder",
  );
  refused(
    () => resolveSettings(flags, {}, { ...CONFIG, newRoundStatus: token }),
    "newRoundStatus",
  );
});

test("the limits of a sync come from the file, or else have defaults", () => {
  expect(resolveSettings({}, {}, CONFIG)).toMatchObject({
    similarityThreshold: 0.4,
    maxNewThingsProjects: 5,
    newRoundStatus: "On Deck",
  });
  const chosen = {
    similarityThreshold: 0.8,
    maxNewThingsProjects: 0,
    newRoundStatus: "Next up",
  };
  expect(resolveSettings({}, {}, { ...CONFIG, ...chosen })).toMatchObject(
    chosen,
  );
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

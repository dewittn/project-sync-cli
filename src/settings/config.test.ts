import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeConfig } from "../../dev/cli/test-cli.ts";
import { withScratchDir } from "../../dev/scratch-dir.ts";
import { Home } from "../home/home.ts";
import {
  emptyConfig,
  loadConfig,
  loadConfigIfAny,
  saveConfig,
} from "./config.ts";

const TOKEN = "Zq8Lm3Xv7Tn2Rb5Wk9Yd4Hs6Pf1Gc0Je";

test("used keys keep their names, and old ones are gone after a save", async () => {
  await withScratchDir(async (dir) => {
    const used = {
      nocodbUrl: "http://127.0.0.1:1",
      nocodbToken: TOKEN,
      projectName: "Base",
      tableId: "mtable",
      fieldMappings: { "Project Name": "title" },
      baseId: "pbase",
      similarityThreshold: 0.7,
      maxNewThingsProjects: 2,
      newRoundStatus: "Next up",
    };
    const file = await writeConfig(dir, {
      ...used,
      tableName: "Stale",
      syncDirection: "push",
      autoSync: true,
      syncInterval: 5,
    });
    const home = await Home.open(dir);
    const config = await loadConfig(home);
    expect(config).toMatchObject({ projectName: "Base", tableId: "mtable" });
    expect(JSON.stringify(config)).not.toContain("Stale");
    await saveConfig(home, config);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(used);
  });
});

test("a missing config is an error that names the folder", async () => {
  await withScratchDir(async (dir) => {
    const home = await Home.open(dir);
    await expect(loadConfig(home)).rejects.toThrow(
      `There is no config.json in ${dir}`,
    );
    expect(await loadConfigIfAny(home)).toBeUndefined();
  });
});

test.each([
  [`{ "nocodbToken": ${TOKEN} }`, "is not valid JSON"],
  [`{ "nocodbToken": "${TOKEN}`, "is not valid JSON"],
  ["", "is not valid JSON"],
  ["[]", "does not hold an object"],
  ["null", "does not hold an object"],
  ['{ "nocodbUrl": 5 }', '"nocodbUrl" is not text'],
  [`{ "nocodbToken": ["${TOKEN}"] }`, '"nocodbToken" is not text'],
  ['{ "fieldMappings": { "Goal": 1 } }', '"fieldMappings" does not map'],
  ['{ "similarityThreshold": "0.7" }', '"similarityThreshold" is not'],
  ['{ "similarityThreshold": 0 }', '"similarityThreshold" is not'],
  ['{ "similarityThreshold": 1.1 }', '"similarityThreshold" is not'],
  ['{ "maxNewThingsProjects": -1 }', '"maxNewThingsProjects" is not'],
  ['{ "maxNewThingsProjects": 1.5 }', '"maxNewThingsProjects" is not'],
  ['{ "maxNewThingsProjects": null }', '"maxNewThingsProjects" is not'],
  ['{ "newRoundStatus": 3 }', '"newRoundStatus" is not'],
  ['{ "newRoundStatus": null }', '"newRoundStatus" is not'],
  ['{ "newRoundStatus": " " }', '"newRoundStatus" is not'],
  ['{ "nocodbToken": "with\\nbreak" }', "character that a request cannot"],
])(
  "a config holding %p stops with its cause, and no token",
  async (text, cause) => {
    await withScratchDir(async (dir) => {
      await writeConfig(dir, text);
      const error = await loadConfig(await Home.open(dir)).catch(
        (reason: Error) => reason,
      );
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain(cause);
      expect(Bun.inspect(error)).not.toContain(TOKEN.slice(0, 5));
    });
  },
);

test("an empty config can be saved and loaded", async () => {
  await withScratchDir(async (dir) => {
    const home = await Home.open(join(dir, "new"));
    await saveConfig(home, emptyConfig());
    expect(await loadConfig(home)).toMatchObject(emptyConfig());
  });
});

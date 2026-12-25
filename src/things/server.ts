import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { join } from "node:path";
import { checkoutFolder, IS_RELEASE } from "../release.ts";
import { NotSentError } from "./errors.ts";

const REAL_SERVER = "/Applications/Things3.app/Contents/MacOS/thingscli";
const FAKE_SERVER = "fake-server.ts";
const FAKE_SCRIPTS = [FAKE_SERVER, "scripted-server.ts"] as const;
const FAKE_FOLDER = "dev/things";
const FAKE_DATA = "dev-data/fake-things.json";
const OWN_GROUP = { detached: true };

export type ServerProcess = ChildProcessWithoutNullStreams;

export type FakeServer = {
  script: (typeof FAKE_SCRIPTS)[number];
  args: string[];
  skipsCheck?: boolean;
};

export const SERVER_NAME = IS_RELEASE ? "Things" : "The fake Things server";

export function startServer(fake?: FakeServer): ServerProcess {
  if (IS_RELEASE && !fake) return spawn(REAL_SERVER, ["mcp"], OWN_GROUP);
  return startFake(fake);
}

function startFake(fake?: FakeServer): ServerProcess {
  if (IS_RELEASE) throw new NotSentError("A release build has no fake Things.");
  const checkout = checkoutFolder();
  const { script, args } = fake ?? {
    script: FAKE_SERVER,
    args: [join(checkout, FAKE_DATA)],
  };
  if (!FAKE_SCRIPTS.includes(script))
    throw new NotSentError(`${String(script)} is not a fake Things server.`);
  return spawn(
    process.execPath,
    ["--no-env-file", join(checkout, FAKE_FOLDER, script), ...args],
    {
      ...OWN_GROUP,
      cwd: checkout,
      env: { BUN_BE_BUN: "1", PATH: process.env.PATH },
    },
  );
}

import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { version } from "../../package.json";
import { REPO_ROOT } from "../paths.ts";
import { withScratchDir } from "../scratch-dir.ts";

type Step = {
  name: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  if?: string;
};
type Job = {
  if?: string;
  "runs-on": string;
  permissions: Record<string, string>;
  steps: Step[];
};
type Workflow = {
  on: object;
  permissions: object;
  jobs: { build: Job; attach: Job };
};

const FILE = join(REPO_ROOT, ".github/workflows/release.yml");
const ONLY_FOR_A_RELEASE = "github.event_name == 'release'";
const PINNED = /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/;
const workflow = Bun.YAML.parse(await Bun.file(FILE).text()) as Workflow;
const { build, attach } = workflow.jobs;

function runOf(job: Job, name: string): string {
  const step = job.steps.find((one) => one.name.includes(name));
  if (!step?.run) throw new Error(`There is no step "${name}".`);
  return step.run;
}

test("Tagging a release: publishing it starts the workflow, and only the job that attaches the files may write", () => {
  expect(workflow.on).toEqual({
    release: { types: ["published"] },
    workflow_dispatch: null,
  });
  expect(workflow.permissions).toEqual({});
  expect(build.permissions).toEqual({ contents: "read" });
  expect(attach.permissions).toEqual({ contents: "write" });
});

test("a run by hand skips the tag, does the rest of the build and attaches nothing", () => {
  const skipped = build.steps.filter((step) => step.if);
  expect(skipped.map(({ name }) => name)).toEqual([
    "Compare the tag with the version in package.json",
  ]);
  expect(skipped[0]!.if).toBe(ONLY_FOR_A_RELEASE);
  expect(build.if).toBeUndefined();
  expect(attach.if).toBe(ONLY_FOR_A_RELEASE);
  const usesTag = build.steps.filter(({ env }) => env?.TAG);
  expect(usesTag).toEqual(skipped);
});

test("every outside action is pinned to a full hash and its step names the version", () => {
  const steps = [...build.steps, ...attach.steps].filter(({ uses }) => uses);
  expect(steps).toHaveLength(4);
  for (const { name, uses = "" } of steps) {
    expect(uses).toMatch(PINNED);
    const [action] = uses.split("@");
    expect(name).toMatch(new RegExp(`\\(${action} v\\d+\\.\\d+\\.\\d+\\)$`));
  }
});

test("no job waits for one of GitHub's Macs", () => {
  for (const job of Object.values(workflow.jobs))
    expect(job["runs-on"]).toBe("ubuntu-24.04");
});

test("the tag is compared first, and the program is checked before it is handed on", () => {
  const order = build.steps.map(({ run = "" }) => run);
  const at = (text: string) => order.findIndex((run) => run.includes(text));
  expect(at("$TAG")).toBe(1);
  const steps = [
    "--frozen-lockfile",
    "bun run typecheck",
    "bun run lint",
    "build:release",
    "dev/release/check-program.ts dist/assets/prjsync-macos-arm64",
  ].map(at);
  const upload = build.steps.findIndex(({ uses = "" }) =>
    uses.startsWith("actions/upload-artifact@"),
  );
  expect(steps).not.toContain(-1);
  expect([...steps, upload]).toEqual(
    [...steps, upload].toSorted((a, b) => a - b),
  );
});

test("no step puts a value from GitHub into its script", () => {
  for (const { run = "" } of [...build.steps, ...attach.steps])
    expect(run).not.toContain("${{");
});

test("a second run after a partial upload replaces the files", () => {
  expect(runOf(attach, "attach the files")).toMatch(
    /gh release upload "\$TAG" .*--clobber/,
  );
});

test("the build stops unless the tag is the version in package.json", async () => {
  await withScratchDir(async (dir) => {
    const cwd = join(dir, "checkout");
    await mkdir(cwd);
    await writeFile(join(cwd, "package.json"), JSON.stringify({ version }));
    const compare = async (TAG: string) =>
      Bun.spawn(
        ["/bin/bash", "-eo", "pipefail", "-c", runOf(build, "Compare the tag")],
        {
          cwd,
          env: { PATH: process.env.PATH, TAG },
          stdout: "ignore",
          stderr: "ignore",
        },
      ).exited;
    expect(await compare(`v${version}`)).toBe(0);
    for (const tag of [version, "v1.0.0", `v${version}-1`, "", "$(true)"])
      expect({ tag, code: await compare(tag) }).toEqual({ tag, code: 1 });
  });
});

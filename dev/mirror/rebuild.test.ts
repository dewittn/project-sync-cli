import { expect, test } from "bun:test";
import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { withScratchDir } from "../scratch-dir.ts";
import compose from "./compose.yaml";
import { LOCAL_URL } from "./instance.ts";

const REBUILD = join(import.meta.dir, "rebuild.ts");
const DEFINITIONS = {
  source: "test",
  table: "Projects",
  fields: [
    { title: "Project Name", type: "SingleLineText" },
    { title: "Goal", type: "LongText" },
    {
      title: "Area",
      type: "MultiSelect",
      options: [{ title: "Personal" }, { title: "Authoring" }],
    },
    {
      title: "Status",
      type: "SingleSelect",
      options: [
        { title: "Backlog" },
        { title: "On Deck" },
        { title: "Potential Projects" },
      ],
    },
    { title: "Things UUID", type: "SingleLineText" },
  ],
};

async function rebuildWithRecordedDocker(files: {
  definitions?: string;
  export?: string;
}) {
  return withScratchDir(async (dir) => {
    const paths = {
      definitions: join(dir, "definitions.json"),
      export: join(dir, "export.json"),
    };
    const calls = join(dir, "docker-calls");
    const docker = join(dir, "bin", "docker");
    await mkdir(join(dir, "bin"));
    await Bun.write(
      docker,
      `#!/bin/sh\necho "$@" >> '${calls}'\necho recorded only >&2\nexit 1\n`,
    );
    await chmod(docker, 0o755);
    if (files.definitions !== undefined)
      await Bun.write(paths.definitions, files.definitions);
    if (files.export !== undefined) await Bun.write(paths.export, files.export);
    const child = Bun.spawn([process.execPath, "--no-env-file", REBUILD], {
      env: {
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        PRJSYNC_DEFINITIONS_FILE: paths.definitions,
        PRJSYNC_EXPORT_FILE: paths.export,
      },
      stdout: "ignore",
      stderr: "pipe",
    });
    const errorText = await new Response(child.stderr).text();
    const dockerCalls = (await Bun.file(calls).exists())
      ? await Bun.file(calls).text()
      : "";
    return { exitCode: await child.exited, errorText, dockerCalls, paths };
  });
}

const definitions = JSON.stringify(DEFINITIONS);
const records = JSON.stringify([{ "Project Name": "Birdhouse" }]);

test.each([
  ["export", "missing", { definitions }],
  ["export", "unreadable", { definitions, export: "[{" }],
  ["definitions", "missing", { export: records }],
  ["definitions", "unreadable", { definitions: "{", export: records }],
] as const)(
  "an %s file that is %s stops the rebuild before Docker is called",
  async (kind, _, files) => {
    const { exitCode, errorText, dockerCalls, paths } =
      await rebuildWithRecordedDocker(files);
    expect(exitCode).toBe(1);
    expect(errorText).toContain(paths[kind]);
    expect(dockerCalls).toBe("");
  },
);

test("the first Docker call names the orbstack context and this project", async () => {
  const { exitCode, errorText, dockerCalls } = await rebuildWithRecordedDocker({
    definitions,
    export: records,
  });
  expect(exitCode).toBe(1);
  expect(errorText).toContain("docker compose down failed: recorded only");
  expect(dockerCalls).toStartWith(
    "--context orbstack compose --project-name prjsync-dev-mirror --file ",
  );
  expect(dockerCalls.trim()).toEndWith("compose.yaml down --volumes");
});

test("only NocoDB is published, and only on 127.0.0.1", () => {
  expect(new URL(LOCAL_URL).hostname).toBe("127.0.0.1");
  expect(compose.services.nocodb.ports).toEqual([
    `${new URL(LOCAL_URL).host}:8080`,
  ]);
  expect(compose.services.database).not.toHaveProperty("ports");
});

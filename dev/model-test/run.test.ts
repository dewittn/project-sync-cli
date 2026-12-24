import { expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { FAKE_KEY } from "./fake-model.ts";
import { FRAME_FILE, nameFile } from "./model-test.ts";

test("rules files outside the project are named by their whole path", async () => {
  expect(nameFile("/one/rules.md")).toBe("/one/rules.md");
  expect(nameFile("/two/rules.md")).toBe("/two/rules.md");
  expect(nameFile(FRAME_FILE)).toBe("dev/model-test/frame.md");
});

test("the program refuses an address elsewhere in one line, and does not show the key", async () => {
  await mkdir(join(import.meta.dir, "../../dev-data"), { recursive: true });
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", join(import.meta.dir, "run.ts")],
    {
      env: {
        OMLX_BASE_URL: "http://models.example.com/v1",
        OMLX_API_KEY: FAKE_KEY,
        OMLX_MODEL: "any",
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect(await child.exited).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toBe(
    "OMLX_BASE_URL is not an http address on 127.0.0.1 or localhost, so nothing was sent.\n",
  );
});

import { expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildProgram } from "../../dev/build/build-program.ts";
import { withTestCli } from "../../dev/cli/test-cli.ts";

const APPLICATIONS = "/Applications/";
const PROGRAM = `import { McpSession } from "./src/things/mcp-session.ts";
const fake = { script: "scripted-server.ts", args: [] } as const;
for (const options of [
  { fake },
  { fake: { ...fake, skipsCheck: true } },
  {},
])
  await McpSession.open({ ...options, timeoutMs: 400 }).then(
    () => console.log("opened"),
    (error) => console.log(error.message),
  );
`;

test("a release build starts the program in the Applications folder and takes no fake", async () => {
  await withTestCli(async ({ checkout, dir, run }) => {
    const server = join(checkout, "src/things/server.ts");
    const elsewhere = join(dir, "no-applications/");
    const source = (await readFile(server, "utf8")).replaceAll(
      APPLICATIONS,
      elsewhere,
    );
    expect(source).toContain(elsewhere);
    expect(source).not.toMatch(/["'`]\/?Applications/);
    await writeFile(server, source);

    const entry = join(checkout, "probe.ts");
    const outfile = join(dir, "probe");
    await writeFile(entry, PROGRAM);
    await buildProgram({ entry, isRelease: true, outfile });
    const { stdout } = await run([], { program: [outfile] });
    const [plain, skipping, real] = stdout.split("\n");
    expect(plain).toBe("A release build has no fake Things.");
    expect(skipping).toBe(plain);
    expect(real).toStartWith(
      `Things is missing: there is no ${elsewhere}Things3.app/`,
    );
  });
}, 300_000);

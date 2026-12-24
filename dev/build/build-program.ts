import { join } from "node:path";
import { REPO_ROOT, TEST_HOME } from "../paths.ts";

const RELEASE = { "import.meta.PRJSYNC_RELEASE": "true" };
const ORDINARY = {
  "import.meta.PRJSYNC_RELEASE": "false",
  "import.meta.PRJSYNC_TEST_HOME": JSON.stringify(TEST_HOME),
};

type BuildOptions = { isRelease: boolean; outfile: string };

export async function buildProgram({
  isRelease,
  outfile,
}: BuildOptions): Promise<void> {
  await Bun.build({
    entrypoints: [join(REPO_ROOT, "src/main.ts")],
    define: isRelease ? RELEASE : ORDINARY,
    compile: { outfile, autoloadDotenv: false, autoloadBunfig: false },
  });
}

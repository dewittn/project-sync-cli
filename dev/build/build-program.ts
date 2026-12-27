import { resolve } from "node:path";
import { REPO_ROOT, TEST_HOME } from "../paths.ts";

const RELEASE = { "import.meta.PRJSYNC_RELEASE": "true" };
const ORDINARY = {
  "import.meta.PRJSYNC_RELEASE": "false",
  "import.meta.PRJSYNC_TEST_HOME": JSON.stringify(TEST_HOME),
  "import.meta.PRJSYNC_CHECKOUT": JSON.stringify(REPO_ROOT),
};

type BuildOptions = {
  entry?: string;
  isRelease: boolean;
  outfile: string;
};

export async function buildProgram({
  entry = "src/main.ts",
  isRelease,
  outfile,
}: BuildOptions): Promise<void> {
  await Bun.build({
    entrypoints: [resolve(REPO_ROOT, entry)],
    define: isRelease ? RELEASE : ORDINARY,
    compile: {
      target: "bun-darwin-arm64",
      outfile,
      autoloadDotenv: false,
      autoloadBunfig: false,
    },
  });
}

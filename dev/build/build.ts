import { join } from "node:path";
import { REPO_ROOT } from "../paths.ts";
import { buildProgram } from "./build-program.ts";

const PROGRAMS = {
  prjsync: "src/main.ts",
  "check-things-writes": "dev/things/check-writes.ts",
};

const isRelease = process.argv.includes("--release");
const name = process.argv.includes("--things-check")
  ? "check-things-writes"
  : "prjsync";
const outfile = join(REPO_ROOT, isRelease ? "dist/release" : "dist", name);

await buildProgram({ entry: PROGRAMS[name], isRelease, outfile });
console.log(
  `Built ${outfile}, which uses ${isRelease ? "REAL data" : "test data only"}`,
);

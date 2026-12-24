import { join } from "node:path";
import { REPO_ROOT } from "../paths.ts";
import { buildProgram } from "./build-program.ts";

const isRelease = process.argv.includes("--release");
const outfile = join(
  REPO_ROOT,
  isRelease ? "dist/release/prjsync" : "dist/prjsync",
);

await buildProgram({ isRelease, outfile });
console.log(
  `Built ${outfile}, which uses ${isRelease ? "REAL data" : "test data only"}`,
);

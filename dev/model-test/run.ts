import { join } from "node:path";
import { Failure } from "../../src/failure.ts";
import { DEV_DATA, MATCHING_CASES_FILE, REPO_ROOT } from "../paths.ts";
import { runModelTest } from "./model-test.ts";
import { readArguments, readModelSettings } from "./settings.ts";

try {
  const { rulesFiles, maxCases } = readArguments(process.argv.slice(2));
  await runModelTest({
    settings: readModelSettings(process.env),
    casesFiles: [
      { path: MATCHING_CASES_FILE, isOptional: true },
      { path: join(REPO_ROOT, "dev/cases/made-up-cases.json") },
    ],
    rulesFiles: [join(REPO_ROOT, "src/agent/rules.md"), ...rulesFiles],
    maxCases,
    folder: join(DEV_DATA, "model-test"),
    print: console.log,
  });
} catch (error) {
  if (!(error instanceof Failure)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}

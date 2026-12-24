import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dir, "..");
export const DEV_DATA = join(REPO_ROOT, "dev-data");
export const DEFINITIONS_FILE = join(DEV_DATA, "projects-definitions.json");
export const EXPORT_FILE = join(DEV_DATA, "projects-export-2026-11-21.json");
export const CONNECTION_FILE = join(DEV_DATA, "mirror-env.sh");
export const FAKE_THINGS_FILE = join(DEV_DATA, "fake-things.json");
export const MATCHING_CASES_FILE = join(DEV_DATA, "matching-cases.json");
export const TEST_HOME = join(DEV_DATA, "test-home");
export const TEST_DECISIONS = join(TEST_HOME, "decisions");

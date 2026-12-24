import { mkdir } from "node:fs/promises";
import { DEV_DATA, SAMPLE_FILE } from "../paths.ts";
import { openRealThings } from "./find-items-client.ts";
import { type ProjectReport, reportProjects } from "./project-report.ts";

try {
  await printReport(await readRealProjects());
} catch (error) {
  console.error(`The read of Things stopped: ${(error as Error).message}`);
  process.exitCode = 1;
}

async function readRealProjects(): Promise<ProjectReport> {
  const session = await openRealThings();
  try {
    return await reportProjects(session);
  } finally {
    await session.close();
  }
}

async function printReport({
  counts,
  fieldCounts,
  unknownFields,
  sample,
}: ProjectReport): Promise<void> {
  console.log(`Open, not repeating: ${counts.open}`);
  console.log(`Repeating: ${counts.repeating}`);
  console.log(`Trashed: ${counts.trashed}`);
  console.log(
    `Closed: ${counts.completed + counts.canceled} (${counts.completed} completed, ${counts.canceled} canceled)`,
  );
  console.log("Projects with each field:");
  Object.entries(fieldCounts).forEach(([name, count]) =>
    console.log(`  ${name}: ${count}`),
  );
  console.log(
    `Fields this read does not know: ${unknownFields.join(", ") || "none"}`,
  );
  if (!sample)
    throw new Error(
      "No closed project has notes, tags, an area and a completion date, so there is no sample.",
    );
  await mkdir(DEV_DATA, { recursive: true });
  await Bun.write(SAMPLE_FILE, `${JSON.stringify(sample, null, 2)}\n`);
  console.log(`Sample project saved to ${SAMPLE_FILE}`);
}

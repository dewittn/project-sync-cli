import { Failure } from "../../src/failure.ts";
import type { WriteResult } from "../../src/things/project-writer.ts";
import type { OpenProject } from "../../src/things/projects.ts";
import { SERVER_NAME } from "../../src/things/server.ts";
import { Things } from "../../src/things/things.ts";

const STATUSES = ["Backlog", "On Deck", "2) Stones"] as const;
const [FIRST_STATUS, ...LATER_STATUSES] = STATUSES;
const FIRST_NOTE = "Made by the check of prjsync's writes. Delete it.";
const LONG_NOTE = `First line, with "quotes", a | and a comma.

- one
- two
  - inside two

1. first
2. second

See [the example](https://example.com/a?b=1&c=2) or https://example.com.
*Stars*, _underscores_ and a trailing space \n🪁 Last line.`;

const [title, area, ...others] = process.argv.slice(2);
if (!title?.trim() || others.length > 0) {
  console.error('Usage: check-things-writes "<title of a new project>" [area]');
  process.exit(2);
}

try {
  process.exitCode = (await checkWrites(title, area ?? null)) ? 0 : 1;
} catch (error) {
  if (!(error instanceof Failure)) throw error;
  console.error(`The check stopped: ${error.message}`);
  process.exitCode = 1;
}

async function checkWrites(
  newTitle: string,
  areaName: string | null,
): Promise<boolean> {
  console.log(`This writes to: ${SERVER_NAME}`);
  const things = await Things.open({ isTrial: false });
  try {
    const { open, closed, setAside } = await things.readProjects();
    const all = [...open, ...closed, ...setAside];
    if (all.some((project) => project.title === newTitle))
      throw new Failure(
        "There is a project with this title already. Nothing was written.",
      );
    return await writeAll(things, newTitle, areaName);
  } finally {
    await things.close();
  }
}

async function writeAll(
  things: Things,
  newTitle: string,
  areaName: string | null,
): Promise<boolean> {
  const wanted = { title: newTitle, notes: FIRST_NOTE, area: areaName };
  const created = await things.createProject(
    { ...wanted, list: "someday", status: FIRST_STATUS },
    {
      onCreated: (id) =>
        console.log(
          `The new project is ${id}. Delete it in Things afterwards.`,
        ),
    },
  );
  print("Create the project", created);
  const id = created.ok ? created.id : created.failure.id;
  if (id === undefined) {
    if (!created.ok && created.failure.written !== "no")
      console.log(`Look in Things for a project named "${newTitle}".`);
    return false;
  }

  let project = await readBack(things, id);
  Object.entries(wanted).forEach(([name, sent]) =>
    compare(name, sent, project[name as keyof typeof wanted]),
  );
  compare("tags", [FIRST_STATUS], project.tags);
  if (!isClean(created)) return stop();

  for (const status of LATER_STATUSES) {
    const result = await things.setStatusTag(project, status, STATUSES);
    print(`Set the status tag "${status}"`, result);
    project = await readBack(things, id);
    compare("tags", [status], project.tags);
    if (!isClean(result)) return stop();
  }

  const written = await things.writeNote(project, LONG_NOTE);
  print("Write the long note", written);
  compare("notes", LONG_NOTE, (await readBack(things, id)).notes);
  return isClean(written);
}

function isClean(result: WriteResult): boolean {
  return result.ok && result.alsoChanged.length === 0;
}

function stop(): false {
  console.log("\nThe check stops here and writes nothing more.");
  return false;
}

async function readBack(things: Things, id: string): Promise<OpenProject> {
  const { open } = await things.readProjects();
  const project = open.find((entry) => entry.id === id);
  if (project) return project;
  throw new Failure(`The new project ${id} is not among the open projects.`);
}

function print(step: string, result: WriteResult): void {
  if (!result.ok)
    return console.log(`\n${step}: FAILED. ${result.failure.message}`);
  const { alsoChanged, shownAfterMs } = result;
  console.log(`\n${step}: confirmed, ${shownAfterMs} ms after it was sent`);
  if (alsoChanged.length > 0)
    console.log(`  WARNING: this also changed ${alsoChanged.join(", ")}`);
}

function compare(name: string, sent: unknown, found: unknown): void {
  const [one, other] = [JSON.stringify(sent), JSON.stringify(found)];
  if (one === other) return console.log(`  ${name}: as sent, ${one}`);
  console.log(`  ${name}: DIFFERENT\n    sent:  ${one}\n    found: ${other}`);
}

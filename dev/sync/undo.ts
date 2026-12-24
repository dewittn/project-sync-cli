import type { JournalEntry } from "../../src/sync/journal.ts";
import type { World } from "./test-sync.ts";

export async function undoFromJournal(world: World): Promise<string[]> {
  const created: string[] = [];
  for (const entry of world.journal().toReversed()) {
    if (entry.event === "created") created.push(`${entry.side} ${entry.id}`);
    if (entry.event === "change" && entry.action === "update")
      await putBack(world, entry);
  }
  return created;
}

async function putBack(
  world: World,
  {
    side,
    recordId,
    projectId,
    old,
  }: Extract<JournalEntry, { event: "change" }>,
): Promise<void> {
  if (side === "nocodb") return world.patch(recordId, old);
  await world.things.change({
    items: [
      { type: "project", operation: "update", id: projectId, attributes: old },
    ],
  });
}

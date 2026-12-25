import type { ProjectRef, RecordId, RecordRef } from "../planning/plan.ts";
import type { Prepared } from "./pass.ts";
import type { RunRecords } from "./run-records.ts";
import type { Task } from "./tasks.ts";
import { isSameId } from "./values.ts";

type Named = { project: ProjectRef | null; record: RecordRef | null };

export function tasksToRetry(
  records: RunRecords,
  prepared: Prepared,
  named: Named,
): Task[] | undefined {
  const { project, record } = named;
  const created = findCreated(records, prepared, named);
  const isNamed = (
    one: { id: RecordId } | null,
    touched: { id: RecordId } | null,
  ) => {
    if (!touched) return one === null;
    if (one) return isSameId(one.id, touched.id);
    return created.has(String(touched.id));
  };
  const tasks = prepared.tasks.filter((task) =>
    project
      ? task.project?.id === project.id
      : isSameId(task.record?.id, record?.id),
  );
  const isAsNamed = tasks.every(
    (task) => isNamed(project, task.project) && isNamed(record, task.record),
  );
  return isAsNamed ? tasks : undefined;
}

export function findCreated(
  { journal }: RunRecords,
  { recovery }: Prepared,
  { project, record }: Named,
): Set<string> {
  const about = {
    projectId: project?.id ?? null,
    recordId: record?.id ?? null,
  };
  const found = recovery.found.filter(({ creation: { change } }) =>
    change.side === "nocodb"
      ? change.projectId === about.projectId
      : isSameId(change.recordId, about.recordId),
  );
  return new Set([
    ...journal.createdFor(about),
    ...found.map(({ id }) => String(id)),
  ]);
}

import type { PlanningInput } from "../../src/planning/input.ts";
import type {
  NewThingsProject,
  Plan,
  ProjectDecision,
  RecordId,
  RoundChange,
  Texts,
} from "../../src/planning/plan.ts";

type Row = Record<string, unknown>;
export type SaveText = (text: string) => string;

export function applyPlan(
  input: PlanningInput,
  plan: Plan,
  saveNote: SaveText = (text) => text,
  isLinkWritten: (created: NewThingsProject) => boolean = () => true,
  isRoundConfirmed: (decision: ProjectDecision) => boolean = () => true,
): PlanningInput {
  const next = structuredClone(input);
  const { primaryKey } = next.table;
  const findRow = (id: RecordId) =>
    next.records.find((row) => row[primaryKey] === id)!;

  rememberRounds(next, plan);
  for (const decision of plan.projects) {
    const row = decision.record ? findRow(decision.record.id) : addRow(next);
    if (decision.recordChanges.length) writeFields(next, row, decision);
    changeProject(next, decision, saveNote);
    const { id } = decision.project;
    forgetMoved(next, decision, row[primaryKey] as RecordId);
    remember(next, id, row, decision.texts);
    rememberChange(
      next,
      decision,
      row[primaryKey] as RecordId,
      isRoundConfirmed(decision),
    );
  }
  for (const created of plan.newThingsProjects) {
    const projectId = createProject(next, created, saveNote);
    if (!isLinkWritten(created)) continue;
    const row = findRow(created.record.id);
    row[created.linkField] = projectId;
    remember(next, projectId, row, created.texts);
  }
  next.records = next.records.filter((row) => row[primaryKey] !== undefined);
  return next;

  function addRow({ table, records }: PlanningInput): Row {
    const row: Row = Object.fromEntries(
      table.fields.map(({ title }) => [title, null]),
    );
    row[primaryKey] = undefined;
    records.push(row);
    return row;
  }
}

function rememberRounds(
  input: PlanningInput,
  { roundsToRemember = [] }: Plan,
): void {
  if (!roundsToRemember.length) return;
  input.knownRounds = [
    ...(input.knownRounds ?? []),
    ...roundsToRemember.map(({ projectId, of, recordId, endedAt }) => ({
      projectId,
      repeating: of,
      recordId,
      end: endedAt ? ("written" as const) : null,
      endedAt,
      move: null,
    })),
  ];
}

function forgetMoved(
  input: PlanningInput,
  { project, recordChanges, round }: ProjectDecision,
  recordId: RecordId,
): void {
  const isMoved = recordChanges.some(({ property }) => property === "id");
  if (!round?.before.projectId || !isMoved) return;
  input.lastSynced = input.lastSynced.filter(
    (one) => one.projectId !== project.id || one.recordId !== recordId,
  );
}

function rememberChange(
  input: PlanningInput,
  { project, recordChanges, round }: ProjectDecision,
  recordId: RecordId,
  isConfirmed: boolean,
): void {
  if (!round || !recordChanges.length) return;
  noteRound(input, project.id, round, recordId, isConfirmed);
}

export function noteRound(
  input: PlanningInput,
  projectId: string,
  { of: repeating, before, status, endedAt }: RoundChange,
  recordId: RecordId,
  isConfirmed: boolean,
): void {
  const end = isConfirmed ? "written" : "unclear";
  input.knownRounds = [
    ...(input.knownRounds ?? []),
    {
      projectId,
      repeating,
      recordId,
      end: endedAt ? end : null,
      endedAt,
      move: { before, status },
    },
  ];
}

function writeFields(
  { table, records }: PlanningInput,
  row: Row,
  { recordChanges, record }: ProjectDecision,
): void {
  if (!record)
    row[table.primaryKey] =
      Math.max(0, ...records.map((one) => Number(one[table.primaryKey] ?? 0))) +
      1;
  for (const { field, from, to } of recordChanges) {
    if ((row[field] ?? null) !== from)
      throw new Error(`The plan has the wrong old value for "${field}".`);
    const { options, type } = table.fields.find(
      ({ title }) => title === field,
    )!;
    const chosen = type === "MultiSelect" ? to.split(",") : [to];
    if (options && !chosen.every((choice) => options.includes(choice)))
      throw new Error(`"${to}" is not an option of "${field}".`);
    row[field] = to.trim() || (options ? null : "");
  }
}

function changeProject(
  { things }: PlanningInput,
  { project, note, tags }: ProjectDecision,
  saveNote: SaveText,
): void {
  const held = things.open.find(({ id }) => id === project.id)!;
  if (note && held.notes !== note.from)
    throw new Error("The plan has the wrong old note.");
  if (note) held.notes = saveNote(note.to);
  if (tags) held.tags = tags.to.toReversed();
}

function createProject(
  { things }: PlanningInput,
  { record, title, notes, area, statusTag }: NewThingsProject,
  saveNote: SaveText,
): string {
  const id = `Created${record.id}`;
  things.open.push({
    id,
    title,
    notes: saveNote(notes),
    area,
    tags: statusTag ? [statusTag] : [],
  });
  return id;
}

function remember(
  input: PlanningInput,
  projectId: string,
  row: Row,
  planned: Texts | null,
): void {
  if (!planned) return;
  const recordId = row[input.table.primaryKey] as RecordId;
  const { open, closed } = input.things;
  const { notes } = [...open, ...closed].find(({ id }) => id === projectId)!;
  const [goalField = ""] =
    Object.entries(input.fieldMappings).find(([, to]) => to === "notes") ?? [];
  input.lastSynced = [
    ...input.lastSynced.filter(
      (other) => other.projectId !== projectId || other.recordId !== recordId,
    ),
    { projectId, recordId, note: notes, goal: String(row[goalField] ?? "") },
  ];
}

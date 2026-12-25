import type {
  Candidate,
  Holder,
  ProjectRef,
  RecordId,
} from "../planning/plan.ts";
import { sameProjectIn } from "../planning/choice.ts";
import { keepsItsRecord } from "../planning/matching.ts";
import { foreseeLink } from "../planning/round-changes.ts";
import { readRounds } from "../planning/rounds.ts";
import { readRecords } from "../planning/records.ts";
import { scoreSimilarity } from "../planning/similarity.ts";
import type { Prepared } from "./pass.ts";
import {
  carriersOfRounds,
  describeFacts,
  hash,
  type Queue,
  type QueuedIssue,
} from "./queue.ts";
import type { SyncIssue } from "./result.ts";
import { findProject } from "./tasks.ts";
import { isSameId } from "./values.ts";

export type OwnerPick = { recordId: RecordId } | { projectId: string };

export function findCandidate(
  prepared: Prepared,
  project: ProjectRef,
  recordId: RecordId,
): Candidate | undefined {
  const { input, tools, recovery } = prepared;
  const records = readRecords(input, tools.fields);
  const found = records.find(({ ref }) => isSameId(ref.id, recordId));
  if (!found) return undefined;
  const carriers = carriersOfRounds(prepared, project.id);
  const { newRoundStatus, lastSynced } = input;
  const { rounds } = readRounds(input);
  const holder = findHolder(prepared, project.id, found);
  return {
    record: found.ref,
    ...scoreSimilarity(project.title, found.ref.title),
    holder,
    canLink:
      (!holder || !keepsItsRecord(holder)) &&
      !recovery.blockedRecords.has(String(recordId)),
    clears: records
      .map(({ ref }) => ref)
      .filter(({ id }) => !isSameId(id, recordId) && carriers.includes(id)),
    ...foreseeLink(rounds.currentFor(project.id), found, {
      rounds,
      fields: tools.fields,
      lastSynced,
      newRoundStatus,
    }),
  };
}

export async function drawIssue(
  { prepared }: Pick<Queue, "prepared">,
  queued: QueuedIssue,
  pick: OwnerPick | null,
): Promise<QueuedIssue> {
  const issue = withPick(prepared, queued.issue, pick);
  const { ignored } = prepared.input;
  const named = [
    ...issue.candidates.map(({ record }) => record.id),
    ...(issue.record ? [issue.record.id] : []),
  ];
  const added: Record<string, unknown> = {
    "the decisions file": {
      question: queued.question,
      ignored: ignored.records.filter((id) =>
        named.some((one) => isSameId(one, id)),
      ),
    },
  };
  if (pick && "projectId" in pick)
    added["the project in Things"] = findProject(
      prepared.tools.snapshot,
      pick.projectId,
    );
  const facts =
    issue === queued.issue
      ? { ...queued.facts }
      : await describeFacts(issue, prepared, undefined);
  for (const [name, value] of Object.entries(added))
    facts[name] = await hash(value);
  return { ...queued, issue, facts };
}

function withPick(
  prepared: Prepared,
  issue: SyncIssue,
  pick: OwnerPick | null,
): SyncIssue {
  if (!pick || !("recordId" in pick) || !issue.project) return issue;
  const { recordId } = pick;
  if (issue.kind === "write_failed") return issue;
  const isPicked = ({ record }: Candidate) => isSameId(record.id, recordId);
  if (issue.candidates.some((one) => isPicked(one) && one.canLink))
    return issue;
  const candidate = findCandidate(prepared, issue.project, recordId);
  if (!candidate) return issue;
  const others = issue.candidates.filter((one) => !isPicked(one));
  return { ...issue, candidates: [...others, candidate] };
}

function findHolder(
  { plan, tools, input }: Prepared,
  projectId: string,
  { ref, projectId: carried }: ReturnType<typeof readRecords>[number],
): Holder | null {
  if (carried && sameProjectIn(input)(carried, projectId)) return null;
  const wanted = plan.projects.find(
    ({ decision, record, project }) =>
      decision === "link" &&
      isSameId(record?.id, ref.id) &&
      project.id !== projectId,
  );
  const named = carried || wanted?.project.id;
  if (!named) return null;
  const holder = readRounds(input).rounds.currentFor(named)?.id ?? named;
  const { state = "missing" } = findProject(tools.snapshot, holder) ?? {};
  return { projectId: holder, state };
}

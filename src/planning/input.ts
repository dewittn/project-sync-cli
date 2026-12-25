import type { FieldMappings } from "../settings/config.ts";
import type { ThingsProjects } from "../things/projects.ts";
import type { RecordId, RoundChange, Texts } from "./plan.ts";

export type TableField = { title: string; type: string; options?: string[] };

export type TableShape = {
  title: string;
  primaryKey: string;
  fields: TableField[];
};

export function holdsMany({ type }: TableField): boolean {
  return type === "MultiSelect";
}

export type SyncedTexts = Texts & { projectId: string; recordId: RecordId };

export type IgnoreList = { projects: string[]; records: RecordId[] };

export type PlanningLimits = {
  similarityThreshold: number;
  maxNewThingsProjects: number;
};

export type KnownRound = {
  projectId: string;
  repeating: string;
  recordId: RecordId | null;
  end: "written" | "unclear" | null;
  endedAt: string | null;
  move: Pick<RoundChange, "before" | "status"> | null;
};

export type PlanningInput = {
  things: ThingsProjects;
  table: TableShape;
  records: Record<string, unknown>[];
  fieldMappings: FieldMappings;
  ignored: IgnoreList;
  recordsInDoubt: RecordId[];
  lastSynced: SyncedTexts[];
  limits: PlanningLimits;
  newRoundStatus: string;
  knownRounds?: KnownRound[];
};

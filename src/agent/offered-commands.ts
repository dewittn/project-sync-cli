import type { RecordId, Resolution } from "../planning/plan.ts";
import type { Chooser } from "../sync/choices.ts";
import type { SyncIssue } from "../sync/result.ts";
import { PLACEHOLDERS } from "./required-text.ts";

export type OfferedCommand = {
  resolution: Resolution;
  recordId?: RecordId;
  text: string;
};

const REASON = `--reason "${PLACEHOLDERS.reason}"`;
const ARGUMENTS: Record<Exclude<Resolution, "link">, string> = {
  create: `--create ${REASON}`,
  "set-status": `--set-status ${REASON}`,
  keep: "--keep",
  text: `--text "${PLACEHOLDERS.text}"`,
  retry: "--retry",
  ignore: "--ignore",
  defer: `--defer "${PLACEHOLDERS.question}"`,
};

const WITH_REASON: Resolution[] = ["link", "create", "set-status"];

export function needsReason(resolution: Resolution): boolean {
  return WITH_REASON.includes(resolution);
}

export function offerCommands(
  issueId: string,
  { allowed, candidates }: Pick<SyncIssue, "allowed" | "candidates">,
  by: Chooser = "agent",
): OfferedCommand[] {
  const start = `prjsync resolve ${issueId}${by === "agent" ? " --agent" : ""}`;
  return allowed.flatMap((resolution): OfferedCommand[] => {
    if (resolution !== "link")
      return [{ resolution, text: `${start} ${ARGUMENTS[resolution]}` }];
    return candidates
      .filter(({ canLink }) => canLink)
      .map(({ record }) => ({
        resolution,
        recordId: record.id,
        text: `${start} --link ${record.id} ${REASON}`,
      }));
  });
}

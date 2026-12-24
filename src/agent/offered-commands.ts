import type { Issue, RecordId, Resolution } from "../planning/plan.ts";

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
  ignore: "--ignore",
  defer: `--defer "${PLACEHOLDERS.question}"`,
};

export function offerCommands(
  issueId: string,
  { allowed, candidates }: Issue,
): OfferedCommand[] {
  const start = `prjsync resolve ${issueId}`;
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

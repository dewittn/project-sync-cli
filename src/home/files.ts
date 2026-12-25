export const HOME_FILES = [
  "config.json",
  "prjsync.log",
  "runs.jsonl",
  "issues.jsonl",
  "issue-ids.jsonl",
  "journal.jsonl",
  "merges.jsonl",
  "synced-texts.jsonl",
  "sync.lock",
] as const;

export type HomeFile = (typeof HOME_FILES)[number];

const RECORD_FILES = [
  "runs.jsonl",
  "issues.jsonl",
  "issue-ids.jsonl",
  "journal.jsonl",
  "merges.jsonl",
  "synced-texts.jsonl",
] as const;

export type RecordFile = (typeof RECORD_FILES)[number];
export type HomeFile =
  | "config.json"
  | "prjsync.log"
  | "sync.lock"
  | RecordFile
  | `trial/${RecordFile}`;

export const HOME_FILES: HomeFile[] = [
  "config.json",
  "prjsync.log",
  "sync.lock",
  ...RECORD_FILES,
  ...RECORD_FILES.map(inTrial),
];

export function inTrial(name: RecordFile): `trial/${RecordFile}` {
  return `trial/${name}`;
}

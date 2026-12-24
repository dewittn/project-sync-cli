export const HOME_FILES = ["config.json", "prjsync.log"] as const;

export type HomeFile = (typeof HOME_FILES)[number];

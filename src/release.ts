import { isStandaloneExecutable } from "bun";

declare global {
  interface ImportMeta {
    readonly PRJSYNC_RELEASE?: boolean;
    readonly PRJSYNC_TEST_HOME?: string;
  }
}

export const IS_RELEASE =
  isStandaloneExecutable && import.meta.PRJSYNC_RELEASE === true;

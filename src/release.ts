import { join } from "node:path";
import { isStandaloneExecutable } from "bun";
import { Failure } from "./failure.ts";

declare global {
  interface ImportMeta {
    readonly PRJSYNC_RELEASE?: boolean;
    readonly PRJSYNC_TEST_HOME?: string;
    readonly PRJSYNC_CHECKOUT?: string;
  }
}

export const IS_RELEASE =
  isStandaloneExecutable && import.meta.PRJSYNC_RELEASE === true;

export function checkoutFolder(): string {
  if (!isStandaloneExecutable) return join(import.meta.dir, "..");
  const built = import.meta.PRJSYNC_CHECKOUT;
  if (built) return built;
  throw new Failure(
    "This build does not know its checkout. Make it with `bun run build`.",
  );
}

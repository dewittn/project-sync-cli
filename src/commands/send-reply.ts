import { type Reply, renderReply } from "../agent/render-reply.ts";
import { Failure } from "../failure.ts";
import type { Session } from "../session.ts";
import type { Settings } from "../settings/settings.ts";
import { isSecretFor } from "./locked-run.ts";

export function sendReply(
  { report, mode }: Session,
  settings: Settings,
  reply: Reply,
): void {
  const isSecret = isSecretFor(settings);
  const forms = [renderReply(reply, "markdown"), renderReply(reply, "json")];
  if (forms.some(isSecret))
    throw new Failure(
      "The reply holds a part of the NocoDB token, so it is not shown.",
    );
  report.result(renderReply(reply, mode.format));
}

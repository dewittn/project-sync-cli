import { type Reply, renderReply } from "../agent/render-reply.ts";
import { Failure } from "../failure.ts";
import type { Session } from "../session.ts";
import type { Settings } from "../settings/settings.ts";
import { describeTrial } from "../trial.ts";
import { isSecretFor } from "./locked-run.ts";

export function sendReply(
  session: Session,
  settings: Settings,
  content: Reply,
): void {
  session.report.result(prepareReply(session, settings, content));
}

export function sendOutcome(
  session: Session,
  settings: Settings,
  content: Reply,
): Promise<boolean> {
  return session.report.outcome(
    prepareReply(session, settings, content),
    isSecretFor(settings),
  );
}

function prepareReply(
  { mode }: Session,
  settings: Settings,
  content: Reply,
): string {
  const reply = { trial: describeTrial(settings), ...content };
  const isSecret = isSecretFor(settings);
  const forms = [renderReply(reply, "markdown"), renderReply(reply, "json")];
  if (forms.some(isSecret))
    throw new Failure(
      "The reply holds a part of the NocoDB token, so it is not shown.",
    );
  return renderReply(reply, mode.format);
}

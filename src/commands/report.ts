import { buildReport } from "../agent/report-view.ts";
import type { Command } from "./command.ts";
import { openRecords } from "./locked-run.ts";
import { sendReply } from "./send-reply.ts";

export const reportCommand: Command = {
  summary: "Show what the latest session did and decided",
  help: `Usage: prjsync report [options]

Prints the facts of the latest session: the last sync, the syncs before it that
began less than twelve hours apart, and every choice since the first of them. It
reads only what prjsync saved, and changes nothing.

  --json   Reply with JSON`,
  options: {},
  async run(session) {
    const settings = await session.loadSettings();
    const records = await openRecords(session, settings);
    sendReply(session, settings, { report: buildReport(records) });
  },
};

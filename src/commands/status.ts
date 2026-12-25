import { RunRecords } from "../sync/run-records.ts";
import type { Command } from "./command.ts";
import { describeConnection, describeSettings } from "./describe.ts";
import { renderLastRun } from "./render-sync.ts";
import { sendReply } from "./send-reply.ts";

export const statusCommand: Command = {
  summary: "Show the settings and the last sync",
  help: `Usage: prjsync status [options]

  -d, --detailed   Also connect to NocoDB and describe the table`,
  options: { detailed: { type: "boolean", short: "d" } },
  async run(session, { detailed }) {
    const settings = await session.loadSettings();
    const { tableId = "" } = settings;
    const records = await RunRecords.open(session.home, tableId);
    const lines = [
      ...describeSettings(session, settings),
      ...renderLastRun(records.lastRun()),
    ];
    if (detailed) lines.push(...(await describeConnection(session, settings)));
    sendReply(session, settings, { message: lines.join("\n") });
  },
};

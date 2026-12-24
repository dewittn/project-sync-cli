import type { Command } from "./command.ts";
import { describeConnection, describeSettings } from "./describe.ts";

export const statusCommand: Command = {
  summary: "Show which data and settings prjsync uses",
  help: `Usage: prjsync status [options]

  -d, --detailed   Also connect to NocoDB and describe the table`,
  options: { detailed: { type: "boolean", short: "d" } },
  async run(session, { detailed }) {
    const settings = await session.loadSettings();
    const lines = describeSettings(session, settings);
    if (detailed) lines.push(...(await describeConnection(session, settings)));
    session.report.result(lines.join("\n"));
  },
};

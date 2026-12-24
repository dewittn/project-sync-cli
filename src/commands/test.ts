import type { Command } from "./command.ts";
import { describeConnection } from "./describe.ts";

export const testCommand: Command = {
  summary: "Test the connection to NocoDB",
  help: `Usage: prjsync test

Reads the configured table once and checks that it has every mapped field.`,
  options: {},
  async run(session) {
    const settings = await session.loadSettings();
    const connection = await describeConnection(session, settings);
    session.report.result(connection.join("\n"));
  },
};

import type { Session } from "../session.ts";
import type { Command } from "./command.ts";
import { describeConnection, describeThings } from "./describe.ts";

const CHECKS = [describeNocoDb, describeThings];

export const testCommand: Command = {
  summary: "Test the connections to NocoDB and Things",
  help: `Usage: prjsync test

Reads the configured table once and checks that it has every mapped field.
Reads the projects in Things and counts the open ones. Each of the two is
tried, also when the other fails.`,
  options: {},
  async run(session) {
    const errors: Error[] = [];
    for (const check of CHECKS) {
      try {
        session.report.result(await check(session));
      } catch (error) {
        errors.push(error as Error);
      }
    }
    const last = errors.pop();
    for (const error of errors) await session.report.fail(error);
    if (last) throw last;
  },
};

async function describeNocoDb(session: Session): Promise<string> {
  const settings = await session.loadSettings();
  return (await describeConnection(session, settings)).join("\n");
}

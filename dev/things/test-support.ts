import { join } from "node:path";
import { withScratchDir } from "../scratch-dir.ts";
import { type FakeThingsData, writeFakeThingsData } from "./fake-data.ts";
import { McpSession } from "./mcp-session.ts";

const FAKE_SERVER = join(import.meta.dir, "fake-server.ts");
const RECORD_THEN_SERVE = 'sent=$1; shift; tee "$sent" | "$@"';

type FakeOptions = {
  allowedTools?: string[];
  pageSize?: number;
  change?: (data: FakeThingsData) => void;
};

export type FakeThings = {
  session: McpSession;
  command: string[];
  sentText: () => Promise<string>;
};

export async function withFakeThings(
  options: FakeOptions,
  work: (fake: FakeThings) => Promise<void>,
): Promise<void> {
  const {
    allowedTools = ["FindItems", "CreateOrUpdateItems"],
    pageSize = 50,
    change,
  } = options;
  await withScratchDir(async (dir) => {
    const dataFile = join(dir, "things.json");
    const sentFile = join(dir, "sent.jsonl");
    await writeFakeThingsData(dataFile);
    if (change) await changeData(dataFile, change);
    const serve = [
      process.execPath,
      "--no-env-file",
      FAKE_SERVER,
      dataFile,
      String(pageSize),
    ];
    const command = ["sh", "-c", RECORD_THEN_SERVE, "sh", sentFile, ...serve];
    const session = await McpSession.open({ command, allowedTools });
    try {
      await work({
        session,
        command,
        sentText: () => Bun.file(sentFile).text(),
      });
    } finally {
      await session.close();
    }
  });
}

async function changeData(
  file: string,
  change: (data: FakeThingsData) => void,
): Promise<void> {
  const data = (await Bun.file(file).json()) as FakeThingsData;
  change(data);
  await Bun.write(file, JSON.stringify(data));
}

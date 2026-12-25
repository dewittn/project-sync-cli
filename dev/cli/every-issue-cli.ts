import { readFile, writeFile } from "node:fs/promises";
import { addNowhere, NAMES, PROJECTS, RECORDS } from "../sync/every-issue.ts";
import { fillThings, SYNC_FIELDS } from "../sync/test-sync.ts";
import { buildFakeThingsData } from "../things/fake-data.ts";
import { type SyncCli, withSyncCli } from "./sync-cli.ts";

const FAILING_RECORD = 9;
const UNCLEAR = { "Project Name": NAMES.unclear, Status: "Backlog" };

export async function withEveryIssueCli(
  work: (cli: SyncCli) => Promise<void>,
  { isTrial = false }: { isTrial?: boolean } = {},
): Promise<void> {
  await withSyncCli(
    async (cli) => {
      const data = buildFakeThingsData();
      fillThings(data, PROJECTS);
      addNowhere(data);
      await writeFile(cli.thingsFile, JSON.stringify(data));
      cli.nocodb.gate = refuseOneRecord;
      await work(cli);
    },
    { records: [...RECORDS, UNCLEAR], fields: SYNC_FIELDS, isTrial },
  );
}

export const refuseOneRecord: SyncCli["nocodb"]["gate"] = async (
  stage,
  { method, body },
) => {
  const isIt = JSON.stringify(body ?? "").includes(`"Id":${FAILING_RECORD}`);
  if (stage === "before" && method === "PATCH" && isIt)
    return Response.json({ msg: "refused" }, { status: 400 });
};

export async function leaveUnclearCreation({
  run,
  thingsFile,
}: SyncCli): Promise<void> {
  const read = async () =>
    JSON.parse(await readFile(thingsFile, "utf8")) as ReturnType<
      typeof buildFakeThingsData
    >;
  const data = await read();
  data.faults = { failsAfter: "CreateOrUpdateItems" };
  await writeFile(thingsFile, JSON.stringify(data));
  await run(["sync"]);
  const after = await read();
  delete after.faults;
  const made = after.items.find(
    ({ attributes }) => attributes.title === NAMES.unclear,
  );
  if (!made) throw new Error("No project was made.");
  made.attributes.title = "Cross seven rivers";
  await writeFile(thingsFile, JSON.stringify(after));
}

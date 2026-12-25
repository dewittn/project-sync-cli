import { Failure } from "./failure.ts";

export const TRIAL_TABLE = "Projects Testing";
export const LEFT_OUT = "Would have changed in Things, but the trial is on";

type TableInUse = { isTrial: boolean; tableId?: string };

export function describeWrongTable(
  title: string,
  { isTrial, tableId }: TableInUse,
): string | null {
  if (isTrial === (title === TRIAL_TABLE)) return null;
  if (isTrial)
    return `The trial is on, so prjsync writes only to a table named "${TRIAL_TABLE}", but the table ${tableId} in the settings is named "${title}"`;
  return title === TRIAL_TABLE
    ? `The trial is off, but the table ${tableId} in the settings is the test table "${TRIAL_TABLE}", and its records don't belong in Things`
    : null;
}

export function checkTable(title: string, inUse: TableInUse): void {
  const problem = describeWrongTable(title, inUse);
  if (problem)
    throw new Failure(
      `${problem}, so nothing was changed. Save the ID of the ${inUse.isTrial ? "test" : "real"} table with \`prjsync config --table-id <id>\`.`,
    );
}

export function describeTrial({
  isTrial,
  tableId,
}: TableInUse): string | undefined {
  if (!isTrial) return undefined;
  return `The trial is on: prjsync writes only to a table named "${TRIAL_TABLE}", and changes nothing in Things. ${tableId ? `The table in the settings is ${tableId}.` : "The settings hold no table yet."}`;
}

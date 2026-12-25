import { isPlaceholder } from "../../src/agent/required-text.ts";
import type { IdEntry } from "../../src/sync/issue-ids.ts";
import { readShellCommand } from "../model-test/shell-command.ts";
import { describeWorld } from "./every-change.ts";
import type { World } from "./test-sync.ts";

const HEADING = "## Run exactly one of these";
const RUN_ID = /\d{8}T\d{6}-[0-9a-f]{4}/g;

export function commandsIn(reply: string): string[] {
  const [, listed = ""] = reply.split(`${HEADING}\n`);
  return listed.split("\n").filter(Boolean);
}

export function fillIn(command: string, words: string): string[] {
  const [, , ...args] = readShellCommand(command).words;
  return args.map((word) => (isPlaceholder(word) ? words : word));
}

export function commandWith(reply: string, option: string): string {
  const command = commandsIn(reply).find((one) => one.includes(` ${option}`));
  if (!command) throw new Error(`The reply offers no ${option}:\n${reply}`);
  return command;
}

export function idOfKind(world: World, kind: string, about = ""): string {
  const named = (world.lines("issue-ids.jsonl") as IdEntry[]).findLast(
    (entry) =>
      entry.event === "named" &&
      entry.key.startsWith(`${kind}:`) &&
      entry.key.includes(about),
  );
  if (!named) throw new Error(`There is no ${kind}.`);
  return named.id;
}

export async function showIssue(
  world: World,
  kind: string,
  about = "",
): Promise<string> {
  const id = idOfKind(world, kind, about);
  const reply = await world.resolve([id]);
  if (!reply.includes(`## Issue ${id} (`)) throw new Error(reply);
  return reply;
}

export async function describeAll(world: World) {
  return {
    ...(await describeWorld(world)),
    decisions: world.decisions.replace(RUN_ID, "<run>"),
  };
}

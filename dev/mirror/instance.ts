import { join } from "node:path";
import compose from "./compose.yaml";

const COMPOSE_FILE = join(import.meta.dir, "compose.yaml");
const START_LIMIT_S = 110;
const COMMAND_LIMIT_MS = 120_000;

export const DOCKER_COMMAND = [
  "docker",
  "--context",
  "orbstack",
  "compose",
  "--project-name",
  compose.name,
  "--file",
  COMPOSE_FILE,
];
export const LOCAL_URL: string =
  compose.services.nocodb.environment.NC_PUBLIC_URL;

export async function deleteInstance(): Promise<void> {
  await runCompose(["down", "--volumes"]);
}

export async function startInstance(): Promise<void> {
  await runCompose([
    "up",
    "--detach",
    "--wait",
    "--wait-timeout",
    String(START_LIMIT_S),
  ]);
}

export async function stopInstance(): Promise<void> {
  await runCompose(["stop"]);
}

async function runCompose(args: string[]): Promise<void> {
  const child = Bun.spawn([...DOCKER_COMMAND, ...args], {
    stdout: "ignore",
    stderr: "pipe",
    timeout: COMMAND_LIMIT_MS,
  });
  const errorText = await new Response(child.stderr).text();
  if ((await child.exited) === 0) return;
  throw new Error(`docker compose ${args[0]} failed: ${errorText.trim()}`);
}

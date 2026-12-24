export class Failure extends Error {
  override name = "Failure";

  get details(): Record<string, unknown> {
    return {};
  }
}

export function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "unknown cause";
}

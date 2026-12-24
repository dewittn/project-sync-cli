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

export function describeError(error: unknown): {
  message: string;
  details: Record<string, unknown>;
} {
  if (error instanceof Failure)
    return { message: error.message, details: error.details };
  const { name, message, stack } =
    error instanceof Error ? error : new Error("something else was thrown");
  return {
    message: `This is a mistake in prjsync: ${name}: ${message}`,
    details: { stack },
  };
}

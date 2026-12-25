import { Failure } from "../failure.ts";
import type { Written } from "../nocodb/request-error.ts";

const WRITTEN_TEXT: Record<Written, string> = {
  no: "This was not written.",
  maybe: "It may have been written all the same.",
  yes: "It was written all the same.",
};

export class ThingsError extends Failure {
  override name = "ThingsError";

  get isCertainlyNotWritten(): boolean {
    return false;
  }
}

export class NotSentError extends ThingsError {
  override name = "NotSentError";

  override get isCertainlyNotWritten(): boolean {
    return true;
  }
}

export class RefusedError extends ThingsError {
  override name = "RefusedError";

  override get isCertainlyNotWritten(): boolean {
    return true;
  }
}

type WriteFailureOptions = {
  what: string;
  title: string;
  reason: string;
  written: Written;
  id?: string;
};

export class WriteFailure extends Failure {
  override name = "WriteFailure";
  readonly title: string;
  readonly written: Written;
  readonly id: string | undefined;
  readonly withoutReason: string;

  constructor({ what, title, reason, written, id }: WriteFailureOptions) {
    super(
      `${what} "${title}" in Things failed: ${withFullStop(reason)} ${WRITTEN_TEXT[written]}`,
    );
    this.title = title;
    this.withoutReason = `${what} "${title}" in Things failed. ${WRITTEN_TEXT[written]}`;
    this.written = written;
    this.id = id;
  }

  override get details(): Record<string, unknown> {
    return { project: this.id, title: this.title, written: this.written };
  }
}

function withFullStop(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

import type { ParseArgsConfig } from "node:util";
import type { Session } from "../session.ts";

export type Options = NonNullable<ParseArgsConfig["options"]>;
export type OptionValues = Record<
  string,
  string | boolean | (string | boolean)[] | undefined
>;

export type Command = {
  summary: string;
  help: string;
  options: Options;
  run: (session: Session, values: OptionValues) => Promise<void>;
};

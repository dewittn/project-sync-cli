import type { ParseArgsConfig } from "node:util";
import type { Session } from "../session.ts";

export type Options = NonNullable<ParseArgsConfig["options"]>;
export type OptionValues = Record<
  string,
  string | boolean | (string | boolean)[] | undefined
>;

export type GivenArguments = {
  positionals: string[];
  problem: string | null;
};

export type Command = {
  summary: string;
  help: string;
  options: Options;
  readsOwnArguments?: true;
  run: (
    session: Session,
    values: OptionValues,
    given: GivenArguments,
  ) => Promise<void>;
};

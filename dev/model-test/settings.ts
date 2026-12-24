import { parseArgs } from "node:util";
import { Failure } from "../../src/failure.ts";

export type TestArguments = { rulesFiles: string[]; maxCases: number };

export type ModelSettings = { address: URL; key: string; model: string };

const THIS_MAC = ["127.0.0.1", "localhost"];
const HEADER_TEXT = /^[\x21-\x7e]+$/;

export function readModelSettings(
  env: Record<string, string | undefined>,
): ModelSettings {
  const [baseUrl, key, model] = [
    "OMLX_BASE_URL",
    "OMLX_API_KEY",
    "OMLX_MODEL",
  ].map((name) => {
    const value = env[name]?.trim();
    if (!value) throw new Failure(`${name} is not set.`);
    return value;
  }) as [string, string, string];
  if (!HEADER_TEXT.test(key))
    throw new Failure("OMLX_API_KEY holds a character that can't be sent.");
  if (model.includes(key))
    throw new Failure("OMLX_MODEL holds the key, so nothing was sent.");
  return { address: readAddress(baseUrl), key, model };
}

export function readArguments(args: string[]): TestArguments {
  const { positionals, values } = parse(args);
  const { cases } = values;
  if (cases !== undefined && !/^[1-9]\d*$/.test(cases))
    throw new Failure("--cases needs a whole number above 0.");
  return {
    rulesFiles: positionals,
    maxCases: cases === undefined ? Infinity : Number(cases),
  };
}

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: { cases: { type: "string" } },
    });
  } catch {
    throw new Failure("Use: run.ts [--cases <number>] [other-rules-file ...]");
  }
}

export function readAddress(baseUrl: string): URL {
  const address = URL.parse(baseUrl);
  const isThisMac =
    address?.protocol === "http:" &&
    THIS_MAC.includes(address.hostname) &&
    !address.username &&
    !address.password;
  if (!isThisMac)
    throw new Failure(
      "OMLX_BASE_URL is not an http address on 127.0.0.1 or localhost, so nothing was sent.",
    );
  const path = address.pathname.replace(/\/+$/, "");
  return new URL(
    `${path.endsWith("/v1") ? path : `${path}/v1`}/`,
    address.origin,
  );
}

import { dirname, join } from "node:path";

const ALLOWED_MODULES = ["node:fs/promises", "node:path", "node:util"];
const ALLOWED_GLOBALS = [
  "AbortSignal",
  "Array",
  "Error",
  "JSON",
  "String",
  "URL",
  "console",
  "fetch",
  "process",
];
const ALLOWED_MEMBERS = [
  "import.meta.dir",
  "process.argv",
  "process.env",
  "process.exitCode",
];
const FETCH_CALL =
  'fetch(new URL(`/api/v2/meta/tables/${tableId}`, address), { method: "GET", headers: { "xc-token": token }, redirect: "manual", proxy: false, signal: AbortSignal.timeout(TIMEOUT_MS) });';
const TEXT = /"(?:[^"\\\n]|\\.)*"/g;
const NAME = /(?<![.\w$])[A-Za-z_$][\w$]*/g;
const MEMBER = /\b(?:process|import\.meta)\b(?:\.\w+)?/g;
const LOADER = /\brequire\b|\bimport\s*\(/g;

export const CHANGED_FETCH = "The one fetch call has another shape.";

type Loaded = { code: Map<string, string>; modules: Set<string> };

export async function findDisallowedCode(script: string): Promise<string[]> {
  const { code, modules } = await loadWithImports(script);
  const all = [...code.values()].join("\n");
  const withoutText = all.replace(TEXT, '""');
  const globals = new Set(Object.getOwnPropertyNames(globalThis));
  const usedGlobals = matches(withoutText, NAME).filter((name) =>
    globals.has(name),
  );
  const found = [
    ...without([...modules], ALLOWED_MODULES),
    ...without(usedGlobals, ALLOWED_GLOBALS),
    ...without(matches(withoutText, MEMBER), ALLOWED_MEMBERS),
    ...matches(withoutText, LOADER),
  ];
  const fetches = withoutText.match(/\bfetch\b/g) ?? [];
  if (fetches.length !== 1) found.push(`fetch is used ${fetches.length} times`);
  if (!all.replace(/\s+/g, " ").includes(FETCH_CALL)) found.push(CHANGED_FETCH);
  return found;
}

async function loadWithImports(
  file: string,
  loaded: Loaded = { code: new Map(), modules: new Set() },
): Promise<Loaded> {
  if (loaded.code.has(file)) return loaded;
  const source = await Bun.file(file).text();
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  loaded.code.set(file, transpiler.transformSync(source));
  for (const { path } of transpiler.scanImports(source)) {
    if (!path.startsWith(".")) loaded.modules.add(path);
    if (path.startsWith("."))
      await loadWithImports(join(dirname(file), path), loaded);
  }
  return loaded;
}

function matches(code: string, pattern: RegExp): string[] {
  return [...new Set(code.match(pattern))];
}

function without(names: string[], allowed: string[]): string[] {
  return names.filter((name) => !allowed.includes(name));
}

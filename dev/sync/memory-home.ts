import type { HomeFile } from "../../src/home/files.ts";
import type { RecordsHome } from "../../src/sync/json-lines.ts";
import type { KillSwitch } from "./kill-switch.ts";

export type SavedFiles = Map<HomeFile, string>;

export function memoryHome(files: SavedFiles, kill: KillSwitch): RecordsHome {
  return {
    folder: "memory",
    async read(name) {
      await kill.live();
      return files.get(name);
    },
    async appendDurably(name, text) {
      await kill.pass(`before a line in ${name}`);
      files.set(name, (files.get(name) ?? "") + text);
      await kill.pass(`after a line in ${name}`);
    },
    async shorten(name, bytes) {
      await kill.live();
      const kept = Buffer.from(files.get(name) ?? "").subarray(0, bytes);
      files.set(name, kept.toString());
    },
  };
}

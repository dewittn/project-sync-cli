import { FAKE_THINGS_FILE } from "../paths.ts";
import { writeFakeThingsData } from "./fake-data.ts";

const file = process.argv[2] ?? FAKE_THINGS_FILE;
await writeFakeThingsData(file);
console.log(`Wrote ${file}`);

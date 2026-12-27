import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const MACH_O = { magic: 0xfeedfacf, headerSize: 32 };
const ARM64 = 0x0100000c;
const EXECUTABLE = 2;
const CODE_SIGNATURE_COMMAND = 0x1d;
const SIGNATURE_MAGIC = 0xfade0cc0;
const CODE_DIRECTORY_MAGIC = 0xfade0c02;
const AD_HOC = 0x2;
const SHA256 = { type: 2, size: 32 };

type Range = { start: number; end: number };

function findSignature(program: Buffer): Range | undefined {
  const commands = program.readUInt32LE(16);
  let at = MACH_O.headerSize;
  for (let index = 0; index < commands; index++) {
    if (program.readUInt32LE(at) === CODE_SIGNATURE_COMMAND) {
      const start = program.readUInt32LE(at + 8);
      return { start, end: start + program.readUInt32LE(at + 12) };
    }
    at += program.readUInt32LE(at + 4);
  }
  return undefined;
}

function hasRightHashes(signed: Buffer, directory: Buffer): boolean {
  const hashes = directory.subarray(directory.readUInt32BE(16));
  const count = directory.readUInt32BE(28);
  const pageSize = 2 ** directory.readUInt8(39);
  if (count !== Math.ceil(signed.length / pageSize)) return false;
  for (let page = 0; page < count; page++) {
    const bytes = signed.subarray(page * pageSize, (page + 1) * pageSize);
    const expected = hashes.subarray(
      page * SHA256.size,
      (page + 1) * SHA256.size,
    );
    if (!createHash("sha256").update(bytes).digest().equals(expected))
      return false;
  }
  return true;
}

export function findFault(program: Buffer): string | undefined {
  if (
    program.length < MACH_O.headerSize ||
    program.readUInt32LE(0) !== MACH_O.magic ||
    program.readUInt32LE(4) !== ARM64 ||
    program.readUInt32LE(12) !== EXECUTABLE
  )
    return "It is not a program for a Mac with Apple silicon.";

  const range = findSignature(program);
  if (!range) return "It has no signature.";
  const { start, end } = range;
  if (end !== program.length) return "Its signature is not at the end.";

  const signature = program.subarray(start, end);
  if (signature.readUInt32BE(0) !== SIGNATURE_MAGIC)
    return "It has no signature.";
  const directory = signature.subarray(signature.readUInt32BE(16));
  if (
    directory.readUInt32BE(0) !== CODE_DIRECTORY_MAGIC ||
    !(directory.readUInt32BE(12) & AD_HOC) ||
    directory.readUInt8(37) !== SHA256.type
  )
    return "Its signature is not an ad hoc one with SHA-256.";
  if (
    directory.readUInt32BE(32) !== start ||
    !hasRightHashes(program.subarray(0, start), directory)
  )
    return "Its signature belongs to other contents.";
  return undefined;
}

if (import.meta.main) {
  const [file = ""] = process.argv.slice(2);
  const fault = findFault(await readFile(file));
  if (fault) throw new Error(`${file} would not start on a Mac. ${fault}`);
  console.log(`${file} is signed and made for a Mac with Apple silicon.`);
}

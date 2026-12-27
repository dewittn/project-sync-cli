import { beforeAll, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildProgram } from "../build/build-program.ts";
import { withScratchDir } from "../scratch-dir.ts";
import { findFault } from "./check-program.ts";

let program: Buffer;

beforeAll(async () => {
  program = await withScratchDir(async (dir) => {
    const outfile = join(dir, "ordinary");
    await buildProgram({ isRelease: false, outfile });
    return readFile(outfile);
  });
});

async function macAccepts(bytes: Buffer): Promise<boolean> {
  return withScratchDir(async (dir) => {
    const file = join(dir, "copy");
    await writeFile(file, bytes);
    const child = Bun.spawn(
      ["/usr/bin/codesign", "--verify", "--strict", file],
      { stdout: "ignore", stderr: "ignore" },
    );
    return (await child.exited) === 0;
  });
}

function changed(change: (copy: Buffer) => void): Buffer {
  const copy = Buffer.from(program);
  change(copy);
  return copy;
}

test("a build is signed for a Mac with Apple silicon, and macOS agrees", async () => {
  expect(findFault(program)).toBeUndefined();
  expect(await macAccepts(program)).toBe(true);
});

const DAMAGED: [name: string, make: () => Buffer, fault: string][] = [
  [
    "one changed byte",
    () =>
      changed((copy) => {
        const middle = copy.length >> 1;
        copy.writeUInt8(copy.readUInt8(middle) ^ 1, middle);
      }),
    "belongs to other contents",
  ],
  [
    "a missing end",
    () => program.subarray(0, program.length - 4096),
    "not at the end",
  ],
  [
    "bytes after the signature",
    () => Buffer.concat([program, Buffer.alloc(16)]),
    "not at the end",
  ],
];

test.each(DAMAGED)("%s is found, and macOS agrees", async (_, make, fault) => {
  const bytes = make();
  expect(findFault(bytes)).toContain(fault);
  expect(await macAccepts(bytes)).toBe(false);
});

test("a program for another computer, and a file that is no program, are refused", () => {
  const x64 = changed((copy) => copy.writeUInt32LE(0x01000007, 4));
  const linux = Buffer.concat([Buffer.from("\x7fELF"), Buffer.alloc(60)]);
  for (const bytes of [x64, linux, Buffer.alloc(0)])
    expect(findFault(bytes)).toContain("not a program for a Mac");
});

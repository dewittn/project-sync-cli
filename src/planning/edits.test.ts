import { expect, test } from "bun:test";
import { seededRandom } from "../../dev/planning/generate.ts";
import { countEdits, readLetters } from "./edits.ts";

function countAllEdits(a: string, b: string): number {
  const counts: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    counts.push([]);
    for (let j = 0; j <= b.length; j++) {
      const options = [
        i && j ? counts[i - 1]![j - 1]! + Number(a[i - 1] !== b[j - 1]) : i + j,
        i ? counts[i - 1]![j]! + 1 : Infinity,
        j ? counts[i]![j - 1]! + 1 : Infinity,
      ];
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        options.push(counts[i - 2]![j - 2]! + 1);
      counts[i]!.push(Math.min(...options));
    }
  }
  return counts[a.length]![b.length]!;
}

test("edits up to the limit are counted exactly, and more give nothing", () => {
  const random = seededRandom(20261224);
  const makeText = () =>
    Array.from({ length: Math.floor(random() * 9) }, () =>
      "abc".charAt(Math.floor(random() * 3)),
    ).join("");
  for (let run = 0; run < 20_000; run++) {
    const [a, b, most] = [makeText(), makeText(), Math.floor(random() * 5)];
    const edits = countAllEdits(a, b);
    expect(countEdits(readLetters(a), readLetters(b), most)).toBe(
      edits <= most ? edits : null,
    );
  }
});

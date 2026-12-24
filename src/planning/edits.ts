export type Letters = { inOrder: number[]; sorted: number[] };

type Rows = { beforeLast: Int32Array; last: Int32Array; row: Int32Array };

const OUT_OF_REACH = 1_000_000;

export function readLetters(text: string): Letters {
  const inOrder = Array.from(text, (letter) => letter.codePointAt(0)!);
  return { inOrder, sorted: inOrder.toSorted((a, b) => a - b) };
}

export function countEdits(
  one: Letters,
  other: Letters,
  most: number,
): number | null {
  const [a, b] = [one.inOrder, other.inOrder];
  if (Math.abs(a.length - b.length) > most) return null;
  if (countUnshared(one.sorted, other.sorted) > most) return null;
  let rows: Rows = {
    beforeLast: new Int32Array(b.length + 1).fill(OUT_OF_REACH),
    last: Int32Array.from({ length: b.length + 1 }, (_, j) => j),
    row: new Int32Array(b.length + 1).fill(OUT_OF_REACH),
  };
  for (let i = 1; i <= a.length; i++) {
    if (fillRow(rows, a, b, i, most) > most) return null;
    const { beforeLast, last, row } = rows;
    rows = { beforeLast: last, last: row, row: beforeLast };
  }
  const edits = rows.last[b.length]!;
  return edits > most ? null : edits;
}

function countUnshared(a: number[], b: number[]): number {
  let [i, j, shared] = [0, 0, 0];
  while (i < a.length && j < b.length) {
    const difference = a[i]! - b[j]!;
    if (difference === 0) shared++;
    if (difference <= 0) i++;
    if (difference >= 0) j++;
  }
  return Math.max(a.length, b.length) - shared;
}

function fillRow(
  { beforeLast, last, row }: Rows,
  a: number[],
  b: number[],
  i: number,
  most: number,
): number {
  const [start, end] = [Math.max(1, i - most), Math.min(b.length, i + most)];
  const [letter, letterBefore] = [a[i - 1], a[i - 2]];
  let edits = start === 1 ? i : OUT_OF_REACH;
  let fewest = edits;
  row[start - 1] = edits;
  for (let j = start; j <= end; j++) {
    const other = b[j - 1];
    const kept = last[j - 1]! + (letter === other ? 0 : 1);
    edits = Math.min(edits + 1, last[j]! + 1, kept);
    if (i > 1 && j > 1 && letter === b[j - 2] && letterBefore === other)
      edits = Math.min(edits, beforeLast[j - 2]! + 1);
    row[j] = edits;
    if (edits < fewest) fewest = edits;
  }
  if (end < b.length) row[end + 1] = OUT_OF_REACH;
  return fewest;
}

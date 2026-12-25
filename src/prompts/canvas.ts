import type { Key } from "./keys.ts";
import { fitRow, type Row, toAnsi } from "./styled.ts";
import type { Stop } from "./terminal.ts";

export type Size = { columns: number; rows: number };
export type View = (size: Size) => Row[];

export type Canvas = {
  readonly isStopped: boolean;
  show: (view: View, ifStopped: View) => void;
  ask: <T>(
    view: View,
    onKey: (key: Key, answer: (value: T) => void) => void,
  ) => Promise<T | Stop>;
  redraw: () => void;
  close: () => void;
};

export const OPEN_CANVAS = "\u001b[?1049h\u001b[?25l";
export const CLOSE_CANVAS = "\u001b[?25h\u001b[?1049l";
const START_OF_FRAME = "\u001b[?2026h\u001b[H";
const END_OF_FRAME = "\u001b[?2026l";
const EMPTY_LINE = "\u001b[2K";

export function toFrame(
  view: View,
  { columns, rows }: Size,
  hasColour: boolean,
): string {
  const drawn = view({ columns, rows });
  const lines = Array.from(
    { length: rows },
    (_, index) =>
      EMPTY_LINE + toAnsi(fitRow(drawn[index] ?? [], columns), hasColour),
  );
  return `${START_OF_FRAME}${lines.join("\r\n")}${END_OF_FRAME}`;
}

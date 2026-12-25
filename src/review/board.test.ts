import { expect, test } from "bun:test";
import { DOWN, press, RETURN, UP } from "../../dev/review/scripted-canvas.ts";
import {
  openReview,
  withEveryIssue,
} from "../../dev/review/scripted-review.ts";
import type { World } from "../../dev/sync/test-sync.ts";
import { Board } from "./board.ts";

const digit = (text: string) => press(text, text);

async function openBoard(world: World): Promise<Board> {
  const review = openReview(world);
  await review.load();
  const board = new Board(review, (text) => text, false);
  board.refresh();
  return board;
}

const numberOf = (board: Board) =>
  board.entries.find(({ id }) => id === board.pointer)!.number;

test("the pointer skips what is done, in both directions, and Return opens only what is open", async () => {
  await withEveryIssue(async (world) => {
    const board = await openBoard(world);
    expect(numberOf(board)).toBe(1);
    board.finish(board.entries[1]!.id, "linked");
    board.press(DOWN);
    expect(numberOf(board)).toBe(3);
    board.press(UP);
    expect(numberOf(board)).toBe(1);
    expect(board.press(RETURN)).toBe("choose");
  });
});

test("a number that is done chooses nothing, and it can start a longer number", async () => {
  await withEveryIssue(
    async (world) => {
      await world.insert({
        "Project Name": "Cross eight rivers",
        Status: "On Hold",
      });
      const board = await openBoard(world);
      const { length } = board.entries;
      expect(length).toBeGreaterThan(9);
      board.press(digit("3"));
      board.finish(board.entries[0]!.id, "linked");
      board.press(digit("1"));
      expect(board.press(RETURN)).toBeNull();
      expect(numberOf(board)).toBe(3);
      board.press(digit("0"));
      expect(numberOf(board)).toBe(10);
      expect(board.press(RETURN)).toBe("choose");
    },
    { isUnclear: true },
  );
});

test("an answered question stays in its group with its number, and one left for later is passed over once", async () => {
  await withEveryIssue(async (world) => {
    const board = await openBoard(world);
    const [first, second] = [board.entries[0]!, board.entries[1]!];
    board.leave(first.id);
    expect(numberOf(board)).toBe(2);
    board.finish(second.id, "linked");
    board.refresh();
    expect(board.entries[0]).toMatchObject({ id: first.id, state: "later" });
    expect(board.entries[1]).toMatchObject({ id: second.id });
  });
});

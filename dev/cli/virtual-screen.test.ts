import { expect, test } from "bun:test";
import { VirtualScreen } from "./virtual-screen.ts";

test("lines, wide characters and a control code that arrives in two pieces are shown as a terminal shows them", () => {
  const screen = new VirtualScreen(6, 3);
  screen.write("one\r\n\u5b66\u4e60\u001b[");
  expect(screen.text).toBe("one\n\u5b66\u4e60\n");
  screen.write("H\u001b[2Knew\r\n\r\n\r\nlast");
  expect(screen.text).toBe("\u5b66\u4e60\n\nlast");
});

test("a line that is too long goes on in the next row", () => {
  const screen = new VirtualScreen(4, 3);
  screen.write("abcdef");
  expect(screen.text).toBe("abcd\nef\n");
});

test("the second screen leaves the ordinary one as it was, and the cursor is known", () => {
  const screen = new VirtualScreen(6, 2);
  screen.write("shell\u001b[?1049h\u001b[?25lmenu");
  expect(screen).toMatchObject({ isAlternate: true, isCursorShown: false });
  expect(screen.text).toBe("menu\n");
  screen.write("\u001b[?25h\u001b[?1049l");
  expect(screen).toMatchObject({ isAlternate: false, isCursorShown: true });
  expect(screen.text).toBe("shell\n");
});

test("a frame is shown only when all of it is there", () => {
  const screen = new VirtualScreen(6, 1);
  screen.write("old\u001b[?2026h\u001b[H\u001b[2Kne");
  expect(screen.text).toBe("old");
  screen.write("w\u001b[?2026l");
  expect(screen.text).toBe("new");
});

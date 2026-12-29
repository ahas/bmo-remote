// What the copy and paste settings make of a text (docs/remote.md, 「The terminal interface」).
import { expect, test } from "bun:test";

import { holdsControlCharacters, isTerminalSelection, stripTrailingSpaces } from "../app/domain/remote/terminal-copy-rules";

test("an OSC 52 naming no selection during or just after a left press is the pointer's, any other a program's", () => {
  expect(isTerminalSelection(";aGk=", true, Infinity)).toBe(true);
  expect(isTerminalSelection(";aGk=", false, 3_000)).toBe(true);
  expect(isTerminalSelection(";aGk=", false, 3_001)).toBe(false);
  expect(isTerminalSelection("c;aGk=", true, 0)).toBe(false);
});

test("blanks at each line's end are stripped, the lines and their indent kept", () => {
  expect(stripTrailingSpaces("  one  \ntwo\t\r\n\nthree   ")).toBe("  one\ntwo\r\n\nthree");
});

test("control characters are found, tabs and line breaks aside", () => {
  expect(holdsControlCharacters("one\ttwo\r\nthree")).toBe(false);

  for (const character of ["\x03", "\x1b", "\x0b", "\x7f", "\x9b"]) {
    expect(holdsControlCharacters(`rm${character}`)).toBe(true);
  }
});

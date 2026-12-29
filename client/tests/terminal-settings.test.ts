// The terminal's settings as the browser keeps them (docs/remote.md, 「The terminal interface」).
import { expect, test } from "bun:test";

import { DEFAULT_TERMINAL_SETTINGS, tidyTerminalSettings } from "../app/domain/remote/terminal-settings";

test("with nothing kept the terminal behaves as it did before the settings", () => {
  expect(tidyTerminalSettings(null)).toEqual({
    rightClick: "none",
    middleClick: "paste",
    copyOnSelect: true,
    confirmPaste: false,
    stripTrailingSpaces: false
  });
});

test("an unknown value falls to its default alone", () => {
  const kept = { rightClick: "extend", middleClick: "open", copyOnSelect: false, confirmPaste: "yes", stripTrailingSpaces: true };

  expect(tidyTerminalSettings(kept)).toEqual({
    ...DEFAULT_TERMINAL_SETTINGS,
    rightClick: "extend",
    copyOnSelect: false,
    stripTrailingSpaces: true
  });
});

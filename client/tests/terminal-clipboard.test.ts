// When a selection tmux hands over after a drag reaches the clipboard (docs/remote.md, 「The terminal interface」).
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";

import { attachTerminalClipboard } from "../app/domain/remote/terminal-clipboard";
import { DEFAULT_TERMINAL_SETTINGS, useTerminalSettings } from "../app/domain/remote/terminal-settings";

import type { Terminal } from "@xterm/xterm";

const written: string[] = [];
const page = new EventTarget();
const realDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

beforeAll(() => {
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void written.push(text) }
  });
});

beforeEach(() => {
  written.length = 0;
  useTerminalSettings().change(DEFAULT_TERMINAL_SETTINGS);
});

afterAll(() => {
  useTerminalSettings().change(DEFAULT_TERMINAL_SETTINGS);

  if (realDocument) Object.defineProperty(globalThis, "document", realDocument);
  else Reflect.deleteProperty(globalThis, "document");

  if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

const pointer = (type: string) => Object.assign(new Event(type), { button: 0 });

// Drags with the left button, then has tmux hand the selection over.
function dragged(text: string) {
  const host = new EventTarget();
  let osc52: (data: string) => boolean = () => false;
  let key: (event: KeyboardEvent) => boolean = () => true;
  const term = {
    attachCustomKeyEventHandler: (handler: typeof key) => {
      key = handler;
    },
    parser: {
      registerOscHandler: (_code: number, handler: typeof osc52) => {
        osc52 = handler;

        return { dispose() {} };
      }
    },
    getSelection: () => "",
    hasSelection: () => false
  };
  const clipboard = attachTerminalClipboard(term as unknown as Terminal, {
    host: host as unknown as HTMLElement,
    keepPicture: async () => null,
    confirmPaste: async () => true
  });

  host.dispatchEvent(pointer("mousedown"));
  page.dispatchEvent(pointer("mouseup"));
  osc52(`;${btoa(text)}`);

  return {
    pressCopy: () =>
      key({ type: "keydown", code: "KeyC", ctrlKey: true, shiftKey: true, preventDefault() {} } as unknown as KeyboardEvent),
    detach: clipboard.detach
  };
}

test("with the default settings the dragged text is on the clipboard as it was handed over", () => {
  const terminal = dragged("kept blanks  \nnext");

  expect(written).toEqual(["kept blanks  \nnext"]);
  terminal.detach();
});

test("with copy on select off nothing is written until the copy shortcut", () => {
  useTerminalSettings().change({ copyOnSelect: false });

  const terminal = dragged("later");

  expect(written).toEqual([]);
  terminal.pressCopy();
  expect(written).toEqual(["later"]);
  terminal.detach();
});

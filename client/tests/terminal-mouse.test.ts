// The rules the right and middle buttons follow (docs/remote.md, 「The terminal interface」).
import { afterAll, beforeAll, expect, test } from "bun:test";

import { attachTerminalMouse, cellRun, comparableText, decideMiddleClick, extendSelection } from "../app/domain/remote/terminal-mouse";
import { DEFAULT_TERMINAL_SETTINGS, useTerminalSettings } from "../app/domain/remote/terminal-settings";

import type { Terminal } from "@xterm/xterm";
import type { MouseState } from "../app/domain/remote/terminal-mouse";

class PointerPress extends Event {
  readonly button: number;

  constructor(type: string, init: { button: number }) {
    super(type, { bubbles: true, cancelable: true });
    this.button = init.button;
  }
}

// Every test file shares one global object, so the stand-ins are taken away once this file's tests are done.
const page = new EventTarget();
const stubbed = ["window", "MouseEvent"] as const;
const before = new Map(stubbed.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));

beforeAll(() => {
  Object.assign(globalThis, { window: page, MouseEvent: PointerPress });
});

afterAll(() => {
  useTerminalSettings().change(DEFAULT_TERMINAL_SETTINGS);

  for (const [name, descriptor] of before) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

// Cells 4 up to 8 of row 1, in a terminal 10 wide.
const selection = { start: { x: 4, y: 1 }, end: { x: 8, y: 1 } };

test("the end nearer the pressed cell moves there, the cell held in the selection", () => {
  expect(extendSelection(selection, { column: 1, row: 1 }, 10)).toEqual({ column: 1, row: 1, length: 7 });
  expect(extendSelection(selection, { column: 9, row: 1 }, 10)).toEqual({ column: 4, row: 1, length: 6 });
  expect(extendSelection(selection, { column: 5, row: 1 }, 10)).toEqual({ column: 5, row: 1, length: 3 });
  expect(extendSelection(selection, { column: 6, row: 1 }, 10)).toEqual({ column: 4, row: 1, length: 3 });
});

test("a run over several rows counts every cell between its ends", () => {
  expect(extendSelection(selection, { column: 2, row: 3 }, 10)).toEqual({ column: 4, row: 1, length: 19 });
  expect(extendSelection(selection, { column: 2, row: 0 }, 10)).toEqual({ column: 2, row: 0, length: 16 });
  expect(cellRun(9, 21, 10)).toEqual({ column: 9, row: 0, length: 12 });
});

test("a held middle click goes to a program using the mouse, or unanswered, and is dropped over history", () => {
  const idle = { program: false, scrolled: false };

  expect(decideMiddleClick(null, "none")).toBe("forward");
  expect(decideMiddleClick({ ...idle, program: true }, "none")).toBe("forward");
  expect(decideMiddleClick({ ...idle, scrolled: true }, "paste")).toBe("drop");
  expect(decideMiddleClick(idle, "none")).toBe("drop");
  expect(decideMiddleClick(idle, "paste")).toBe("paste");
});

test("the terminal's selection and tmux's compare alike whatever their line ends", () => {
  expect(comparableText("one  \r\ntwo\r\n")).toBe(comparableText("one\ntwo"));
});

test("a middle click handed to the program after its release leaves the next one outside the terminal alone", async () => {
  let overTerminal = true;
  let answer: (state: MouseState) => void = () => {};
  const asked = new Promise<MouseState>((resolve) => {
    answer = resolve;
  });
  const host = Object.assign(new EventTarget(), { contains: () => overTerminal });

  useTerminalSettings().change({ middleClick: "none" });

  const detach = attachTerminalMouse({ onWriteParsed: () => ({ dispose() {} }) } as unknown as Terminal, {
    host: host as unknown as HTMLElement,
    ask: () => asked,
    copySelection() {},
    pasteText: async () => {},
    onTerminalSelection: () => () => {},
    clipboardBlocked() {}
  });
  const seen: string[] = [];

  for (const type of ["mousedown", "mouseup"]) page.addEventListener(type, () => seen.push(type));

  const click = () => ["mousedown", "mouseup"].map((type) => page.dispatchEvent(new PointerPress(type, { button: 1 })));

  // Both held until the service says the program uses the mouse, then handed over.
  expect(click()).toEqual([false, false]);
  expect(seen).toEqual([]);
  answer({ program: true, scrolled: false });
  await asked;
  expect(seen).toEqual(["mousedown", "mouseup"]);

  overTerminal = false;
  expect(click()).toEqual([true, true]);
  expect(seen).toEqual(["mousedown", "mouseup", "mousedown", "mouseup"]);
  detach();
});

test("with the default settings the right and middle buttons ask nothing and no event is blocked", async () => {
  const host = Object.assign(new EventTarget(), { contains: () => true });
  let asked = 0;

  useTerminalSettings().change(DEFAULT_TERMINAL_SETTINGS);

  const detach = attachTerminalMouse({ onWriteParsed: () => ({ dispose() {} }) } as unknown as Terminal, {
    host: host as unknown as HTMLElement,
    ask: async () => {
      asked += 1;

      return null;
    },
    copySelection() {},
    pasteText: async () => {},
    onTerminalSelection: () => () => {},
    clipboardBlocked() {}
  });
  const passed = [1, 2].flatMap((button) =>
    ["mousedown", "mouseup", "contextmenu", "paste"].flatMap((type) =>
      [page, host].map((target) => target.dispatchEvent(new PointerPress(type, { button })))
    )
  );

  // Past the timers a release sets.
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(passed).not.toContain(false);
  expect(asked).toBe(0);
  detach();
});

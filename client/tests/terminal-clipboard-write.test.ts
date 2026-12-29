// The clipboard write a press opens (docs/remote.md, 「The terminal interface」), against a stand-in clipboard that
// writes its item once the content arrives, as a browser does.
import { afterAll, beforeEach, expect, test } from "bun:test";

import { createPressWrite } from "../app/domain/remote/terminal-clipboard-write";

class FakeClipboardItem {
  constructor(readonly types: Record<string, Promise<Blob>>) {}
}

const written: string[] = [];
let refuses = false;

async function write([item]: FakeClipboardItem[]): Promise<void> {
  if (refuses) throw new Error("NotAllowedError");

  const content = await item!.types["text/plain"]!;

  written.push(await content.text());
}

const realItem = globalThis.ClipboardItem;
const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

beforeEach(() => {
  written.length = 0;
  refuses = false;
  Object.assign(globalThis, { ClipboardItem: FakeClipboardItem });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
});

afterAll(() => {
  Object.assign(globalThis, { ClipboardItem: realItem });

  if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

test("a text filled in after the press is written, once", async () => {
  const press = createPressWrite();

  press.open();

  expect(await press.fill("late")).toBe(true);
  expect(press.fill("again")).toBeNull();
  expect(written).toEqual(["late"]);
});

test("a dropped write puts nothing on the clipboard", () => {
  const press = createPressWrite();

  press.open();
  press.drop();

  expect(press.fill("never")).toBeNull();
  expect(written).toEqual([]);
});

test("opening again drops the write before it", async () => {
  const press = createPressWrite();

  press.open();
  press.open();

  expect(await press.fill("second")).toBe(true);
  expect(written).toEqual(["second"]);
});

test("a refused write answers false", async () => {
  refuses = true;

  const press = createPressWrite();

  press.open();

  expect(await press.fill("refused")).toBe(false);
});

test("a browser with no ClipboardItem opens nothing", () => {
  Object.assign(globalThis, { ClipboardItem: undefined });

  const press = createPressWrite();

  press.open();

  expect(press.fill("text")).toBeNull();
});

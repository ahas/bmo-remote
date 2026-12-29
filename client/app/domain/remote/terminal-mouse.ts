// What the right and middle buttons do in the remote terminal where the settings give them something to do
// (docs/remote.md, 「The terminal interface」). tmux keeps mouse reporting on, so whether the program in the pane
// uses the mouse is asked of the service, and a click it uses is left to it. With the default settings nothing
// is asked and no event is touched.
import type { Terminal } from "@xterm/xterm";

import { terminalSettings } from "./terminal-settings";

import type { MiddleClickAction } from "./terminal-settings";

export interface MouseState {
  program: boolean;
  scrolled: boolean;
  buffer?: string;
}

// A cell of the buffer, from 0.
export interface Cell {
  column: number;
  row: number;
}

// A selection as xterm names one: its first cell, and the one after its last.
export interface CellRange {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

export interface CellRun extends Cell {
  length: number;
}

/** The cells from `from` to before `to`, both counted row by row, as `Terminal.select` takes them. */
export function cellRun(from: number, to: number, columns: number): CellRun {
  return { column: from % columns, row: Math.floor(from / columns), length: to - from };
}

/** The selection with the end nearer to `cell` moved there, the cell itself held in it. */
export function extendSelection(selection: CellRange, cell: Cell, columns: number): CellRun {
  const start = selection.start.y * columns + selection.start.x;
  const end = selection.end.y * columns + selection.end.x;
  const at = cell.row * columns + cell.column;

  return Math.abs(at - start) < Math.abs(at - end) ? cellRun(at, end, columns) : cellRun(start, at + 1, columns);
}

export type MiddleDecision = "forward" | "drop" | "paste";

/** What becomes of a held middle click; an unanswered question leaves it to the program. */
export function decideMiddleClick(state: MouseState | null, action: MiddleClickAction): MiddleDecision {
  if (state === null || state.program) return "forward";
  if (state.scrolled || action === "none") return "drop";

  return "paste";
}

// A selection's text as xterm and tmux both give it: xterm joins lines with CRLF on Windows.
export function comparableText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
}

export interface TerminalMouseOptions {
  host: HTMLElement;
  // Where the pointer goes, or null where the service does not say in time.
  ask: (buffer: boolean) => Promise<MouseState | null>;
  copySelection: () => void;
  pasteText: (text: string) => Promise<void>;
  // Calls `listener` with the text of every selection tmux hands over, until the returned function is called.
  onTerminalSelection: (listener: (text: string) => void) => () => void;
  // The browser would not let the page read the clipboard.
  clipboardBlocked: () => void;
}

interface Drag {
  press: Cell;
  release: Cell;
}

interface RightPress {
  selection: CellRange | undefined;
  cell: Cell;
  release: () => void;
}

interface MiddlePress {
  target: EventTarget;
  down: MouseEvent;
  up: MouseEvent | null;
  decision: MiddleDecision | null;
}

export function attachTerminalMouse(term: Terminal, options: TerminalMouseOptions): () => void {
  const { host } = options;

  let pressed: Cell | null = null;
  let drag: Drag | null = null;
  let selected: string | null = null;
  // The text the selection made again here holds, for as long as that selection stands.
  let mirrored: string | null = null;
  let right: RightPress | null = null;
  let menuFollowsRightPress = false;
  let middle: MiddlePress | null = null;
  // Set while the browser's own paste of a held middle click is thrown away.
  let discardingPaste = false;
  const replayed = new WeakSet<Event>();

  function cellAt(event: MouseEvent): Cell | null {
    const screen = host.querySelector(".xterm-screen");

    if (!screen) return null;

    const box = screen.getBoundingClientRect();
    const within = (value: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(value)));

    return {
      column: within((event.clientX - box.left) / (box.width / term.cols), term.cols),
      row: within((event.clientY - box.top) / (box.height / term.rows), term.rows) + term.buffer.active.viewportY
    };
  }

  // Selects the cells from `from` to before `to` where they hold `text`.
  function selectWhereSame(from: number, to: number, text: string): boolean {
    if (to <= from) return false;

    const run = cellRun(from, to, term.cols);

    term.select(run.column, run.row, run.length);

    return comparableText(term.getSelection()) === text;
  }

  // A double or triple click: the text is looked for on the pressed row, over the pressed cell.
  function selectOnRow(cell: Cell, text: string): boolean {
    const line = term.buffer.active.getLine(cell.row);

    if (!line) return false;

    for (let start = cell.column; start >= 0; start -= 1) {
      if (line.getCell(start)?.getWidth() === 0 || !line.translateToString(true, start).startsWith(text)) continue;

      let end = start + 1;

      while (end < term.cols && line.translateToString(false, start, end).length < text.length) end += 1;

      if (end <= cell.column) continue;

      const from = cell.row * term.cols + start;

      return selectWhereSame(from, from + end - start, text);
    }

    return false;
  }

  // tmux ends its own selection with the drag, so the same cells are selected in the browser's terminal.
  function mirrorSelection(made: Drag, raw: string): void {
    const text = comparableText(raw);
    const press = made.press.row * term.cols + made.press.column;
    const release = made.release.row * term.cols + made.release.column;
    const from = Math.min(press, release);
    const to = Math.max(press, release);
    const found =
      text !== "" &&
      (press === release
        ? selectOnRow(made.press, text)
        // Without the end cell first: compared with blanks trimmed, one blank too many would pass too.
        : selectWhereSame(from, to, text) || selectWhereSame(from, to + 1, text));

    if (found) mirrored = text;
    else term.clearSelection();
  }

  function keepsSelection(): boolean {
    const { rightClick, copyOnSelect } = terminalSettings();

    return rightClick === "extend" || !copyOnSelect;
  }

  async function actOnRightClick(press: RightPress, released: Promise<void>): Promise<void> {
    const [state] = await Promise.all([options.ask(false), released]);

    if (state === null || state.program) return;

    const action = terminalSettings().rightClick;

    if (action === "paste" && !state.scrolled) {
      let text: string;

      try {
        text = await navigator.clipboard.readText();
      } catch {
        options.clipboardBlocked();

        return;
      }

      await options.pasteText(text);
    } else if (action === "extend" && press.selection) {
      const run = extendSelection(press.selection, press.cell, term.cols);

      mirrored = null;

      term.select(run.column, run.row, run.length);

      if (terminalSettings().copyOnSelect) options.copySelection();
    }

    term.focus();
  }

  function replay(target: EventTarget, event: MouseEvent): void {
    const again = new MouseEvent(event.type, event);

    replayed.add(again);
    target.dispatchEvent(again);
  }

  function settleMiddle(press: MiddlePress, state: MouseState | null): void {
    // A newer press has taken its place.
    if (middle !== press) return;

    const decision = decideMiddleClick(state, terminalSettings().middleClick);

    press.decision = decision;

    if (decision === "forward") {
      middle = null;
      replay(press.target, press.down);

      if (press.up) replay(press.target, press.up);

      return;
    }

    if (decision === "paste" && state?.buffer !== undefined) {
      term.focus();
      void options.pasteText(state.buffer);
    }

    if (press.up) middle = null;
  }

  function holdMiddle(event: Event): void {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function onMiddleDown(event: MouseEvent): void {
    const { middleClick, confirmPaste } = terminalSettings();

    middle = null;
    discardingPaste = false;

    if ((middleClick !== "none" && !confirmPaste) || !event.target) return;

    const press: MiddlePress = { target: event.target, down: event, up: null, decision: null };

    middle = press;
    discardingPaste = true;
    holdMiddle(event);
    void options.ask(true).then((state) => settleMiddle(press, state));
  }

  function onWindowMouseDown(event: MouseEvent): void {
    if (replayed.has(event) || event.button !== 1 || !host.contains(event.target as Node)) return;

    onMiddleDown(event);
  }

  function onWindowMouseUp(event: MouseEvent): void {
    if (replayed.has(event)) return;

    if (event.button === 0 && pressed) {
      const release = cellAt(event);

      drag = release ? { press: pressed, release } : null;
      pressed = null;
    } else if (event.button === 2) {
      const press = right;

      right = null;
      // After xterm has reported the release, which clears its selection.
      if (press) setTimeout(press.release, 0);
    } else if (event.button === 1) {
      // The browser pastes on the release, before this timer runs.
      setTimeout(() => {
        discardingPaste = false;
      }, 0);

      if (!middle) return;

      middle.up = event;
      holdMiddle(event);

      // Answered already, so the press is over; otherwise the answer finds the release held.
      if (middle.decision !== null) middle = null;
    }
  }

  function onHostMouseDown(event: MouseEvent): void {
    menuFollowsRightPress = false;
    // A middle release that never came does not keep later pastes discarded.
    if (event.button !== 1) discardingPaste = false;

    if (event.button === 0) {
      drag = null;
      selected = null;
      mirrored = null;
      pressed = cellAt(event);
    } else if (event.button === 2 && terminalSettings().rightClick !== "none") {
      const cell = cellAt(event);

      if (!cell) return;

      menuFollowsRightPress = true;

      // Read now: xterm clears its selection as it reports the press.
      const press: RightPress = { selection: term.getSelectionPosition(), cell, release: () => {} };
      const released = new Promise<void>((resolve) => {
        press.release = resolve;
      });

      right = press;
      void actOnRightClick(press, released);
    }
  }

  function onContextMenu(event: Event): void {
    if (!menuFollowsRightPress) return;

    menuFollowsRightPress = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function onWindowPaste(event: Event): void {
    if (discardingPaste) holdMiddle(event);
  }

  const offSelection = options.onTerminalSelection((text) => {
    if (keepsSelection()) selected = text;
  });
  // The screen is tmux's again once what came with the selection has been written.
  const written = term.onWriteParsed(() => {
    // tmux draws the live screen after a drag through history: the cells then hold other words.
    if (mirrored !== null && comparableText(term.getSelection()) !== mirrored) {
      term.clearSelection();
      mirrored = null;
    }

    if (selected === null || !drag) return;

    mirrorSelection(drag, selected);
    selected = null;
  });

  window.addEventListener("mousedown", onWindowMouseDown, true);
  window.addEventListener("mouseup", onWindowMouseUp, true);
  window.addEventListener("paste", onWindowPaste, true);
  host.addEventListener("mousedown", onHostMouseDown, true);
  host.addEventListener("contextmenu", onContextMenu, true);

  return () => {
    window.removeEventListener("mousedown", onWindowMouseDown, true);
    window.removeEventListener("mouseup", onWindowMouseUp, true);
    window.removeEventListener("paste", onWindowPaste, true);
    host.removeEventListener("mousedown", onHostMouseDown, true);
    host.removeEventListener("contextmenu", onContextMenu, true);
    offSelection();
    written.dispose();
    middle = null;
    right = null;
  };
}

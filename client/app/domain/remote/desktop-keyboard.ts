// The phone's on-screen keyboard for the remote desktop (docs/remote.md, 「The on-screen keyboard」). The
// component reads keys from the window while focus is inside it, and a phone's keyboard types into a text box.
// So what is typed into a box standing inside the component is mirrored on the desktop.

import { commonPrefixLength } from "./terminal-ime";
import { virtualKeyboard } from "./virtual-keyboard";

export interface DesktopKeyboard {
  // Raises the phone's keyboard: focus in the box, given again where the box kept it with the keyboard
  // down. Returns whether the box has focus.
  show: () => boolean;
  // Takes focus out of the box, so the phone's keyboard goes down.
  hide: () => void;
}

// Where what the box types goes: typed characters, and a key or chord pressed a number of times,
// named by its physical code with its modifiers joined in front by `+` (docs/remote.md, 「The on-screen
// keyboard」).
export interface DesktopTyping {
  text: (text: string) => void;
  key: (name: string, count?: number) => void;
}

// What a 12-key keyboard (천지인) spells a syllable with on its way, as ranges of characters: the dots
// of an unfinished vowel, conjoining jamo no syllable took up, and the old compatibility jamo, ㆍ
// among them. No key of the desktop types them, so the desktop drops them (docs/remote.md, 「The
// on-screen keyboard」).
// The last range begins at the Hangul filler, which draws nothing.
const UNFINISHED = /[·‥ᄀ-ᇿㅤ-ㆎ]/u;

// What the desktop holds of a line the box holds: the box's text, its Hangul composed, without what
// no key of the desktop types.
function desktopLine(value: string): string {
  return [...value.normalize("NFC")]
    .filter((character) => !UNFINISHED.test(character))
    .join("");
}

// The least a phone's keyboard takes off the visual viewport (px), so a browser bar coming and going is
// not taken for one.
export const KEYBOARD_LEAST_PX = 120;

// The keys the box sends as keys, by the browser's name, with the physical code each is sent by.
// Every one but the deletions ends the line.
export const DESKTOP_KEYS: readonly { key: string; code: string }[] = [
  { key: "Enter", code: "Enter" },
  { key: "Backspace", code: "Backspace" },
  { key: "Delete", code: "Delete" },
  { key: "Tab", code: "Tab" },
  { key: "Escape", code: "Escape" },
  { key: "ArrowLeft", code: "ArrowLeft" },
  { key: "ArrowRight", code: "ArrowRight" },
  { key: "ArrowUp", code: "ArrowUp" },
  { key: "ArrowDown", code: "ArrowDown" },
  { key: "Home", code: "Home" },
  { key: "End", code: "End" },
  { key: "PageUp", code: "PageUp" },
  { key: "PageDown", code: "PageDown" }
];

const DELETIONS = new Set(["Backspace", "Delete"]);
const LINE_BREAKS = new Set(["insertLineBreak", "insertParagraph"]);
// The key code a browser reports for a key the IME took.
const IME_KEY_CODE = 229;

// A chord's name: its modifiers, then the key's physical code.
function chordName(event: KeyboardEvent, code: string): string {
  const modifiers = [event.ctrlKey && "ctrl", event.altKey && "alt", event.shiftKey && "shift", event.metaKey && "meta"].filter(Boolean);

  return [...modifiers, code].join("+");
}

// The physical code of a letter or digit key, read from the character it typed: a phone's keyboard
// reports no code of its own.
function characterCode(character: string): string {
  return /^[0-9]$/.test(character) ? `Digit${character}` : `Key${character.toUpperCase()}`;
}

// A text box standing inside the component, whose line is mirrored on the desktop.
//
// It stands in the component's shadow root because the component takes keys only while focus is
// inside it. What the box holds is what was typed on the desktop since it was last emptied, less what
// no key of the desktop types: every change of the box — a syllable still being composed included —
// takes back with Backspace what no longer matches and types the rest. None of the box's own key
// events reach the component, which would otherwise type them a second time.
export function attachDesktopKeyboard(
  root: ShadowRoot,
  options: { label: string; typing: () => DesktopTyping; focused: (on: boolean) => void }
): DesktopKeyboard {
  const box = document.createElement("textarea");

  box.setAttribute("autocapitalize", "off");
  box.setAttribute("autocomplete", "off");
  box.setAttribute("autocorrect", "off");
  box.setAttribute("spellcheck", "false");
  box.setAttribute("aria-label", options.label);
  Object.assign(box.style, {
    position: "absolute",
    left: "0",
    bottom: "0",
    width: "1px",
    height: "1px",
    opacity: "0",
    border: "0",
    padding: "0",
    resize: "none"
  });
  root.append(box);

  // What the desktop holds of the line being written.
  let sent = "";
  let composing = false;
  // The line ended while a composition could still be alive; the box is emptied once it is not.
  let lineEnded = false;

  function mirror(): void {
    const value = desktopLine(box.value);
    const prefix = commonPrefixLength(sent, value);
    const taken = [...sent.slice(prefix)].length;
    const fresh = value.slice(prefix);

    sent = value;

    if (taken > 0) options.typing().key("Backspace", taken);
    if (fresh) options.typing().text(fresh);
  }

  // The phone's keyboard is laid over the page while the box has focus, so the desktop keeps its place
  // and its size; the view moves to show what it covers.
  function overlay(on: boolean): void {
    const keyboard = virtualKeyboard();

    if (keyboard) keyboard.overlaysContent = on;
  }

  // Empties the box, but never under a composition: a keyboard that has its text changed under it
  // loses the place its composition started.
  function endLine(): void {
    if (composing) {
      lineEnded = true;

      return;
    }

    lineEnded = false;
    box.value = "";
    sent = "";
  }

  function onInput(event: Event): void {
    const { inputType } = event as InputEvent;

    if (LINE_BREAKS.has(inputType)) {
      box.value = box.value.replace(/[\r\n]+$/, "");
      mirror();
      options.typing().key("Enter");
      endLine();

      return;
    }

    mirror();
  }

  function onCompositionStart(): void {
    composing = true;
  }

  function onCompositionEnd(): void {
    composing = false;
    mirror();

    if (lineEnded) endLine();
  }

  function onKeyDown(event: KeyboardEvent): void {
    event.stopPropagation();

    if (event.isComposing || event.keyCode === IME_KEY_CODE) return;

    const known = DESKTOP_KEYS.find((one) => one.key === event.key);
    const chord = event.ctrlKey || event.altKey || event.metaKey;

    if (known && DELETIONS.has(known.key) && !chord) {
      // A deletion in the box is carried by the change it makes; on an empty box there is none.
      if (box.value !== "") return;

      event.preventDefault();
      options.typing().key(known.code);

      return;
    }

    if (known) {
      event.preventDefault();
      mirror();
      options.typing().key(chordName(event, known.code));
      endLine();

      return;
    }

    if (chord && /^[A-Za-z0-9]$/.test(event.key)) {
      event.preventDefault();
      mirror();
      options.typing().key(chordName(event, characterCode(event.key)));
      endLine();
    }
  }

  function hold(event: Event): void {
    event.stopPropagation();
  }

  // Whether the phone's keyboard has come up for the box since it took focus, and the visual viewport's
  // height when it did. A phone that lowers its keyboard by its own key leaves focus in the box, which
  // would raise it again with the next touch, so the box lets go of focus once the keyboard has gone
  // down (docs/remote.md, 「The on-screen keyboard」).
  let raised = false;
  let viewportHeight = 0;

  function keyboardWent(up: boolean): void {
    if (up) raised = true;
    else if (raised) box.blur();
  }

  function onGeometry(): void {
    keyboardWent(virtualKeyboard()!.boundingRect.height > 0);
  }

  function onViewport(): void {
    keyboardWent(window.visualViewport!.height < viewportHeight - KEYBOARD_LEAST_PX);
  }

  function watchKeyboard(on: boolean): void {
    const keyboard = virtualKeyboard();
    const method = on ? "addEventListener" : "removeEventListener";

    raised = false;

    if (keyboard) keyboard[method]("geometrychange", onGeometry);
    else if (window.visualViewport) {
      viewportHeight = window.visualViewport.height;
      window.visualViewport[method]("resize", onViewport);
    }
  }

  function onFocus(): void {
    watchKeyboard(true);
    options.focused(true);
  }

  function onBlur(): void {
    watchKeyboard(false);
    overlay(false);
    composing = false;
    lineEnded = false;
    box.value = "";
    sent = "";
    options.focused(false);
  }

  // A press on the desktop may move its caret, so what the box holds is no longer that line.
  function onPress(event: Event): void {
    if (event.target !== box) endLine();
  }

  box.addEventListener("input", onInput);
  box.addEventListener("compositionstart", onCompositionStart);
  box.addEventListener("compositionend", onCompositionEnd);
  box.addEventListener("keydown", onKeyDown);
  box.addEventListener("keyup", hold);
  box.addEventListener("keypress", hold);
  box.addEventListener("focus", onFocus);
  box.addEventListener("blur", onBlur);
  root.addEventListener("mousedown", onPress, true);

  const isOpen = () => root.activeElement === box;

  return {
    show() {
      if (isOpen()) {
        if (raised) return true;

        box.blur();
      }

      overlay(true);
      box.focus({ preventScroll: true });

      if (!isOpen()) overlay(false);

      return isOpen();
    },
    hide() {
      if (isOpen()) box.blur();
    }
  };
}

// Typing through the component itself, in its Unicode mode, until the keys socket is ready: a
// character as a key press carrying it, and a key by the physical code it has. The desktop takes only
// the characters its keymap has, and a chord goes as its key alone.
export function componentTyping(): DesktopTyping {
  function press(key: string, code: string): void {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true }));
  }

  return {
    text(text) {
      for (const character of text) press(character, "");
    },
    key(name, count = 1) {
      const known = DESKTOP_KEYS.find((one) => one.code === name.split("+").at(-1));

      if (!known) return;

      for (let index = 0; index < count; index += 1) press(known.key, known.code);
    }
  };
}

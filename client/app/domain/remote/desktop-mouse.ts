// What a mouse over the remote desktop is kept from doing to the page (docs/remote.md, 「One desktop」).

// A mouse's back and forward buttons are the desktop's while the pointer is over it: the browser is
// kept from moving through its history, and the component still reads the press and the release.
export function holdHistoryButtons(host: HTMLElement): () => void {
  const hold = (event: MouseEvent): void => {
    if (event.button === 3 || event.button === 4) event.preventDefault();
  };
  const types = ["mousedown", "mouseup", "auxclick", "pointerup"] as const;

  for (const type of types) host.addEventListener(type, hold as EventListener, true);

  return () => {
    for (const type of types) host.removeEventListener(type, hold as EventListener, true);
  };
}

// What floats over the page and holds focus while it is open: the component library's popovers,
// menus and select lists, and dialogs.
const FLOATING = '[data-reka-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

// The component takes focus the moment the mouse comes over it, so it can take the keys. A pointer
// on its way into something floating over the desktop crosses the desktop, and focus taken there
// closes that thing as focus leaving it. So while focus stands in something floating, the mouse
// coming over the desktop does not reach the component; a press on it still does. The mouse coming
// over an element does not leave the shadow root it happens in, so this stands in the component's.
export function holdHoverFocus(root: ShadowRoot): () => void {
  const hold = (event: Event): void => {
    const focused = document.activeElement;

    if (focused instanceof Element && focused.closest(FLOATING) !== null) event.stopPropagation();
  };

  root.addEventListener("mouseenter", hold, true);

  return () => root.removeEventListener("mouseenter", hold, true);
}

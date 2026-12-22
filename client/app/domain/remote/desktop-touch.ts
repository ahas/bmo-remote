// A finger's gestures on the remote desktop (docs/remote.md, 「One desktop」). IronRDP's component reads a mouse
// from its canvas, which a phone does not give: a finger makes pointer events and, for a tap, a click at most.
// So the gestures are turned into the mouse events the canvas reads.

import type { DesktopView, Point } from "./desktop-view";

// Travel past this is a drag, not a tap (px).
export const TAP_SLOP_PX = 8;
// Holding this long without moving is a right press (ms).
export const LONG_PRESS_MS = 500;
// Two fingers moving this far is one wheel step (px).
export const WHEEL_STEP_PX = 20;
// In pointer mode, how far the pointer moves for each pixel the finger moves.
export const POINTER_SPEED = 1.5;
// In pointer mode, a finger put down again this soon after a tap, and this near it, drags (ms, px).
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 24;

// How a finger works the desktop: where it touches, or like a laptop's touchpad moving a pointer.
export type DesktopTouchMode = "touch" | "pointer";

const LEFT = 0;
const RIGHT = 2;

// How far apart the first two fingers are.
function spread(touches: TouchList): number {
  return Math.hypot(touches[1]!.clientX - touches[0]!.clientX, touches[1]!.clientY - touches[0]!.clientY);
}

function average(touches: TouchList): Point {
  let x = 0;
  let y = 0;

  for (let index = 0; index < touches.length; index += 1) {
    x += touches[index]!.clientX;
    y += touches[index]!.clientY;
  }

  return { x: x / touches.length, y: y / touches.length };
}

// Gestures on the desktop's place, turned into mouse events on the canvas. In touch mode:
// - a tap is a left click where the finger was;
// - a drag is a left-button drag;
// - holding still is a right click;
// - two fingers moving up or down turn the wheel.
// In pointer mode the finger moves a pointer instead, as on a touchpad: a drag moves it, a tap is a
// left click where it stands, holding still is a right click there, a tap and a second touch that
// moves is a left-button drag, and two fingers turn the wheel.
// While the view can be moved, two fingers pinch and move it instead of turning the wheel, and in touch
// mode a drag moves it instead of holding the button.
export function attachDesktopTouch(
  host: HTMLElement,
  canvas: () => HTMLCanvasElement | null,
  mode: () => DesktopTouchMode = () => "touch",
  view: DesktopView | null = null
): () => void {
  let start: Point | null = null;
  let last: Point = { x: 0, y: 0 };
  let pointer: Point | null = null;
  let lastTap: { at: number; point: Point } | null = null;
  let pointerDrag = false;
  let moved = false;
  let dragging = false;
  let longFired = false;
  let twoFinger = false;
  let wheelY = 0;
  let panning = false;
  // Where two fingers moving the view last were: how far apart, and their middle.
  let pinch: { spread: number; middle: Point } | null = null;
  let longTimer: ReturnType<typeof setTimeout> | undefined;

  const previousTouchAction = host.style.touchAction;

  // The browser must not pan or zoom the page with these gestures; they are the desktop's.
  host.style.touchAction = "none";

  function mouse(type: string, point: Point, button: number, buttons: number): void {
    canvas()?.dispatchEvent(
      new MouseEvent(type, {
        clientX: point.x,
        clientY: point.y,
        button,
        buttons,
        bubbles: true,
        composed: true,
        cancelable: true
      })
    );
  }

  function click(point: Point, button: number): void {
    const held = button === RIGHT ? 2 : 1;

    mouse("mousemove", point, LEFT, 0);
    mouse("mousedown", point, button, held);
    mouse("mouseup", point, button, 0);
  }

  function wheel(point: Point, deltaY: number): void {
    canvas()?.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: point.x,
        clientY: point.y,
        deltaY,
        deltaMode: 0,
        bubbles: true,
        composed: true,
        cancelable: true
      })
    );
  }

  function pointerMode(): boolean {
    return mode() === "pointer";
  }

  // Where the pointer stands: kept inside the canvas, and put in its middle the first time.
  function pointerAt(): Point {
    const bounds = canvas()?.getBoundingClientRect();

    pointer ??= bounds ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 } : { ...last };

    return pointer;
  }

  function movePointer(dx: number, dy: number): Point {
    const bounds = canvas()?.getBoundingClientRect();
    const at = pointerAt();
    const x = at.x + dx * POINTER_SPEED;
    const y = at.y + dy * POINTER_SPEED;

    pointer = bounds
      ? { x: Math.min(bounds.right - 1, Math.max(bounds.left, x)), y: Math.min(bounds.bottom - 1, Math.max(bounds.top, y)) }
      : { x, y };

    return pointer;
  }

  // Where a press lands: under the finger, or where the pointer stands.
  function pressPoint(finger: Point): Point {
    return pointerMode() ? pointerAt() : finger;
  }

  function cancelLong(): void {
    clearTimeout(longTimer);
    longTimer = undefined;
  }

  function onTouchStart(event: TouchEvent): void {
    event.preventDefault();

    if (event.touches.length >= 2) {
      cancelLong();

      if (dragging) mouse("mouseup", last, LEFT, 0);

      dragging = false;
      panning = false;
      twoFinger = true;
      wheelY = average(event.touches).y;
      pinch = { spread: spread(event.touches), middle: average(event.touches) };

      return;
    }

    const touch = event.touches[0]!;

    start = { x: touch.clientX, y: touch.clientY };
    last = start;
    moved = false;
    dragging = false;
    panning = false;
    longFired = false;
    twoFinger = false;
    pointerDrag = false;

    if (pointerMode()) {
      const now = Date.now();
      const again = lastTap !== null && now - lastTap.at <= DOUBLE_TAP_MS && Math.hypot(start.x - lastTap.point.x, start.y - lastTap.point.y) <= DOUBLE_TAP_PX;

      lastTap = null;

      if (again) {
        pointerDrag = true;
        mouse("mousedown", pointerAt(), LEFT, 1);

        return;
      }
    } else {
      mouse("mousemove", start, LEFT, 0);
    }

    longTimer = setTimeout(() => {
      longTimer = undefined;

      if (moved || twoFinger || !start) return;

      longFired = true;
      click(pressPoint(start), RIGHT);
    }, LONG_PRESS_MS);
  }

  function onTouchMove(event: TouchEvent): void {
    event.preventDefault();

    if (twoFinger) {
      if (event.touches.length < 2) return;

      if (view?.movable() && pinch) {
        const middle = average(event.touches);
        const apart = spread(event.touches);

        view.pan(middle.x - pinch.middle.x, middle.y - pinch.middle.y);
        if (pinch.spread > 0) view.zoom(apart / pinch.spread, middle);
        pinch = { spread: apart, middle };

        return;
      }

      const y = average(event.touches).y;
      const steps = Math.trunc((y - wheelY) / WHEEL_STEP_PX);

      if (steps === 0) return;

      wheelY += steps * WHEEL_STEP_PX;
      // Fingers going up move the content up, as a wheel turned toward the reader does.
      wheel(average(event.touches), -steps * WHEEL_STEP_PX);

      return;
    }

    const touch = event.touches[0];

    if (!touch || !start) return;

    if (pointerMode()) {
      const previous = last;

      last = { x: touch.clientX, y: touch.clientY };

      if (!moved && Math.hypot(last.x - start.x, last.y - start.y) > TAP_SLOP_PX) {
        moved = true;
        cancelLong();
      }

      if (moved || pointerDrag) mouse("mousemove", movePointer(last.x - previous.x, last.y - previous.y), LEFT, pointerDrag ? 1 : 0);

      return;
    }

    const previous = moved ? last : start;

    last = { x: touch.clientX, y: touch.clientY };

    if (!moved && Math.hypot(last.x - start.x, last.y - start.y) > TAP_SLOP_PX) {
      moved = true;
      cancelLong();

      if (!longFired && view?.movable()) {
        panning = true;
      } else if (!longFired) {
        dragging = true;
        mouse("mousedown", start, LEFT, 1);
      }
    }

    if (panning) view?.pan(last.x - previous.x, last.y - previous.y);
    else if (moved) mouse("mousemove", last, LEFT, dragging ? 1 : 0);
  }

  function onTouchEnd(event: TouchEvent): void {
    // The browser's own mouse events after a tap would click a second time.
    if (event.cancelable) event.preventDefault();

    cancelLong();

    if (twoFinger) {
      if (event.touches.length === 0) {
        twoFinger = false;
        pinch = null;
      }

      return;
    }

    if (pointerDrag) {
      mouse("mouseup", pointerAt(), LEFT, 0);
      pointerDrag = false;
    } else if (dragging) {
      mouse("mouseup", last, LEFT, 0);
      dragging = false;
    } else if (panning) {
      panning = false;
    } else if (start && !moved && !longFired && event.type === "touchend") {
      click(pressPoint(start), LEFT);

      if (pointerMode()) lastTap = { at: Date.now(), point: start };
    }

    start = null;
  }

  const options = { capture: true, passive: false } as const;

  host.addEventListener("touchstart", onTouchStart, options);
  host.addEventListener("touchmove", onTouchMove, options);
  host.addEventListener("touchend", onTouchEnd, options);
  host.addEventListener("touchcancel", onTouchEnd, options);

  return () => {
    cancelLong();
    host.style.touchAction = previousTouchAction;
    host.removeEventListener("touchstart", onTouchStart, true);
    host.removeEventListener("touchmove", onTouchMove, true);
    host.removeEventListener("touchend", onTouchEnd, true);
    host.removeEventListener("touchcancel", onTouchEnd, true);
  };
}

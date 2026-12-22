import { virtualKeyboard } from "./virtual-keyboard";

// A place in the window, in its own pixels.
export type Point = { x: number; y: number };

// How far two fingers may magnify the desktop while the phone's keyboard is up.
export const MAX_ZOOM = 4;

// The desktop as shown while the phone's keyboard is laid over it: moved and magnified, so what the
// keyboard covers can be brought into sight (docs/remote.md, 「One desktop」). The keyboard going down
// puts it back as it was.
export interface DesktopView {
  // Whether the keyboard is up, so gestures move the view.
  movable: () => boolean;
  // The keyboard came up or went down.
  keyboard: (up: boolean) => void;
  pan: (dx: number, dy: number) => void;
  // Magnifies by a factor, keeping the point of the window under it where it is.
  zoom: (factor: number, at: Point) => void;
  detach: () => void;
}

// A view of the element holding the desktop, which stands over the whole of its place. The element
// is moved by a transform, so its place keeps its size and the component reads a press where the
// desktop is shown under it.
export function createDesktopView(host: HTMLElement): DesktopView {
  let up = false;
  let scale = 1;
  let x = 0;
  let y = 0;
  // How much of the place's foot the keyboard covers (px).
  let covered = 0;

  function readCovered(): void {
    const rect = virtualKeyboard()?.boundingRect;
    const place = (host.parentElement ?? host).getBoundingClientRect();

    covered = rect && rect.height > 0 ? Math.min(place.height, Math.max(0, place.bottom - rect.top)) : 0;
  }

  // Keeps the view on the desktop: never past its edges, and the part above the keyboard filled.
  function apply(): void {
    if (!up) {
      scale = 1;
      x = 0;
      y = 0;
      host.style.transform = "";
      host.style.transformOrigin = "";

      return;
    }

    const width = host.clientWidth;
    const height = host.clientHeight;

    x = Math.min(0, Math.max(width - width * scale, x));
    y = Math.min(0, Math.max(height - covered - height * scale, y));
    host.style.transformOrigin = "0 0";
    host.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  function onGeometry(): void {
    readCovered();
    apply();
  }

  return {
    movable: () => up,
    keyboard(on) {
      if (on === up) return;

      up = on;

      if (on) {
        virtualKeyboard()?.addEventListener("geometrychange", onGeometry);
        readCovered();
      } else {
        virtualKeyboard()?.removeEventListener("geometrychange", onGeometry);
        covered = 0;
      }

      apply();
    },
    pan(dx, dy) {
      if (!up) return;

      x += dx;
      y += dy;
      apply();
    },
    zoom(factor, at) {
      if (!up) return;

      const next = Math.min(MAX_ZOOM, Math.max(1, scale * factor));
      const bounds = host.getBoundingClientRect();
      const kept = 1 - next / scale;

      x += (at.x - bounds.left) * kept;
      y += (at.y - bounds.top) * kept;
      scale = next;
      apply();
    },
    detach() {
      virtualKeyboard()?.removeEventListener("geometrychange", onGeometry);
      up = false;
      apply();
    }
  };
}

/** Asking the canvas to centre and select the element an issue points at. */

export const CANVAS_JUMP_EVENT = "nodus:canvas-jump";
const PENDING_MS = 3000;

let pending: { path: string; at: number } | null = null;

/** Called by the editor page when an issue is chosen; the canvas may not be open yet. */
export function requestCanvasJump(path: string): void {
  pending = { path, at: Date.now() };
  window.dispatchEvent(new CustomEvent(CANVAS_JUMP_EVENT, { detail: path }));
}

/** The jump requested just before the canvas mounted, if any. */
export function takePendingJump(): string | null {
  const found = pending;
  pending = null;
  if (!found || Date.now() - found.at > PENDING_MS) return null;
  return found.path;
}

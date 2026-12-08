import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { Icon } from "./Icon";

type Size = "default" | "full";

type Props = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  ariaDescribedBy?: string;
  size?: Size;
  headerActions?: ReactNode;
  hideHeader?: boolean;
  /** When false, Escape / backdrop clicks don't close it and the close button
   * is hidden — for blocking flows the user must complete (e.g. profile setup). */
  dismissible?: boolean;
};

export function Modal({
  open,
  onClose,
  title,
  children,
  ariaDescribedBy,
  size = "default",
  headerActions,
  hideHeader = false,
  dismissible = true,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const openLocationKeyRef = useRef<string | null>(null);

  // If the user navigates (via NavLink, back button, etc.) while the modal is
  // open, close it. Without this, an open dialog stays in the top layer over
  // the new page and silently absorbs subsequent header clicks, making the
  // top menu appear broken.
  useEffect(() => {
    if (open) {
      if (openLocationKeyRef.current === null) {
        openLocationKeyRef.current = location.key;
      } else if (openLocationKeyRef.current !== location.key) {
        onClose();
      }
    } else {
      openLocationKeyRef.current = null;
    }
  }, [open, location.key, onClose]);

  // A layout effect, so the dialog is open in the same commit that adds it.
  // The stylesheet lays a dialog out even before it is open, and a passive
  // effect would leave it in the page for a moment as a closed dialog.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      if (closeBtnRef.current) {
        closeBtnRef.current.focus();
      } else {
        // No header → focus the dialog itself so the browser doesn't pick
        // an arbitrary descendant and draw a focus ring around it.
        dialog.focus();
      }
    } else {
      if (dialog.open) dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => onClose();
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose]);

  useEffect(() => {
    if (!open || !dismissible) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose, dismissible]);

  // For blocking modals, swallow the native dialog `cancel` (Escape) so the
  // browser can't dismiss it out from under a flow the user must complete.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dismissible) return;
    const onCancel = (e: Event) => e.preventDefault();
    dialog.addEventListener("cancel", onCancel);
    return () => dialog.removeEventListener("cancel", onCancel);
  }, [dismissible, open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  const isFull = size === "full";

  const dialogStyle: React.CSSProperties = isFull
    ? {
        width: "min(1280px, calc(100vw - 96px))",
        height: "min(900px, calc(100vh - 96px))",
        maxWidth: "none",
        maxHeight: "none",
      }
    : {
        maxWidth: "560px",
        width: "calc(100% - var(--space-8))",
        maxHeight: "calc(100vh - var(--space-8))",
        height: "fit-content",
      };

  const bodyStyle: React.CSSProperties | undefined = isFull
    ? { padding: 0, flex: 1, overflow: "auto" }
    : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="modal-title"
      aria-describedby={ariaDescribedBy}
      tabIndex={-1}
      className="nd-dialog"
      style={dialogStyle}
      onMouseDown={(e) => {
        // Backdrop dismiss: react on mousedown rather than click so the
        // subsequent click can land on whatever element ends up under the
        // cursor (e.g. a header NavLink) once the dialog is gone. The
        // synthetic ``click`` that follows a backdrop mousedown otherwise
        // targets the dialog and is swallowed by the top-layer overlay.
        if (!dismissible) return;
        if (e.button !== 0) return;
        if (e.target !== dialogRef.current) return;
        const x = e.clientX;
        const y = e.clientY;
        onClose();
        requestAnimationFrame(() => {
          const el = document.elementFromPoint(x, y);
          const anchor = el?.closest?.("a[href]");
          if (anchor instanceof HTMLAnchorElement) {
            anchor.click();
          }
        });
      }}
    >
      {!hideHeader && (
        <div className="nd-dialog__header">
          <h2 id="modal-title" className="nd-dialog__title">
            {title}
          </h2>
          <div className="nd-dialog__tools">
            {headerActions}
            {dismissible && (
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="nd-icon-btn nd-icon-btn--bare"
              >
                <Icon name="close" />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="nd-dialog__body" style={bodyStyle}>
        {children}
      </div>
    </dialog>
  );
}

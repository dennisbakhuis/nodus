/**
 * Styled confirmation dialog.
 *
 * Replaces the browser's native ``window.confirm()`` (which can't be
 * styled, doesn't match the app's typography, and looks especially out
 * of place on dark themes / mobile). Built on top of shared/Modal so it
 * inherits the same focus management, escape-to-close, and overlay
 * dismiss behaviour.
 *
 * Usage:
 *
 *   const confirm = useConfirm();
 *   ...
 *   if (await confirm({ title: "Delete cycle?", body: "...", danger: true })) {
 *     deleteCycle();
 *   }
 *   ...
 *   <ConfirmDialogHost />   // mount once near the page root
 */

import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useState,
} from "react";
import { Button } from "./Button";
import { Modal } from "./Modal";

type ConfirmOptions = {
  title: string;
  body: ReactNode;
  /** Custom confirm button label. Defaults to "Confirm" / "Delete" when danger. */
  confirmLabel?: string;
  /** Custom cancel button label. Defaults to "Cancel". */
  cancelLabel?: string;
  /** Marks the confirm action as destructive — red button + "Delete" default. */
  danger?: boolean;
};

type ConfirmContextValue = (opts: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

type DialogState = ConfirmOptions & {
  resolve: (value: boolean) => void;
};

type Props = {
  children: ReactNode;
};

export function ConfirmProvider({ children }: Props) {
  const [pending, setPending] = useState<DialogState | null>(null);

  const confirm = useCallback<ConfirmContextValue>((opts) => {
    return new Promise<boolean>((resolve) => {
      setPending({ ...opts, resolve });
    });
  }, []);

  const close = useCallback((result: boolean) => {
    setPending((curr) => {
      if (curr) curr.resolve(result);
      return null;
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <Modal open={true} onClose={() => close(false)} title={pending.title}>
          <div
            style={{
              fontSize: "var(--type-body)",
              color: "var(--neutral-ink)",
              lineHeight: "var(--line-height-body)",
            }}
          >
            {pending.body}
          </div>
          <div className="nd-dialog__actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => close(false)}
            >
              {pending.cancelLabel ?? "Cancel"}
            </Button>
            <Button
              type="button"
              variant={pending.danger ? "danger" : "primary"}
              onClick={() => close(true)}
              autoFocus
            >
              {pending.confirmLabel ?? (pending.danger ? "Delete" : "Confirm")}
            </Button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmContextValue {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used inside a <ConfirmProvider>");
  }
  return ctx;
}

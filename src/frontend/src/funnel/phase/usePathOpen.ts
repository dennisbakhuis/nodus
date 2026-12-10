import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useLocation } from "react-router-dom";
import { REVEAL_EVENT } from "./pathModel";

export type PathOpenState = {
  isOpen: (key: string) => boolean;
  toggle: (key: string) => void;
  /** Open the item that holds the element with this id and scroll to it. */
  reveal: (id: string) => void;
};

function focusTarget(element: HTMLElement) {
  if (element.matches("input, select, textarea")) {
    element.focus({ preventScroll: true });
    return;
  }
  const control = element.querySelector<HTMLElement>(
    "input:not([type=hidden]), select, textarea",
  );
  control?.focus({ preventScroll: true });
}

/**
 * Which items of the phase path are open.
 *
 * The current item starts open. When another item becomes current it opens
 * and the one that was current closes; the reader opens and closes any other. The URL hash, a
 * `revealPathItem` call and the section's own links open the item that holds
 * their target and scroll to it; a field or document target also gets focus.
 *
 * Parameters
 * ----------
 * currentKey
 *     Item key of the current item, or null.
 * owners
 *     Element id to the item key that holds the element.
 * sectionRef
 *     The section, to tell its own targets from others on the page.
 */
export function usePathOpen(
  currentKey: string | null,
  owners: Map<string, string>,
  sectionRef: RefObject<HTMLElement | null>,
): PathOpenState {
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(currentKey ? [currentKey] : []),
  );
  const [seenCurrent, setSeenCurrent] = useState(currentKey);
  const [pending, setPending] = useState<{ id: string } | null>(null);
  const ownersRef = useRef(owners);

  if (seenCurrent !== currentKey) {
    setSeenCurrent(currentKey);
    const next = new Set(open);
    if (seenCurrent) next.delete(seenCurrent);
    if (currentKey) next.add(currentKey);
    setOpen(next);
  }

  useEffect(() => {
    ownersRef.current = owners;
  }, [owners]);

  const toggle = useCallback((key: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const reveal = useCallback((id: string) => {
    const owner = ownersRef.current.get(id);
    if (owner) {
      setOpen((prev) => (prev.has(owner) ? prev : new Set([...prev, owner])));
    }
    setPending({ id });
  }, []);

  useEffect(() => {
    if (!pending) return;
    const element = document.getElementById(pending.id);
    if (element) {
      element.scrollIntoView?.({ block: "start" });
      if (
        element.id.startsWith("field-") ||
        element.id.startsWith("deliverable-")
      ) {
        focusTarget(element);
      }
    }
    setPending(null);
  }, [pending]);

  useEffect(() => {
    function onReveal(event: Event) {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id !== "string") return;
      const element = document.getElementById(id);
      const mine =
        ownersRef.current.has(id) ||
        Boolean(element && sectionRef.current?.contains(element));
      if (!mine) return;
      event.preventDefault();
      reveal(id);
    }
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [reveal, sectionRef]);

  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const id = decodeURIComponent(hash.slice(1));
    if (ownersRef.current.has(id)) reveal(id);
  }, [hash, reveal]);

  const isOpen = useCallback((key: string) => open.has(key), [open]);
  return { isOpen, toggle, reveal };
}

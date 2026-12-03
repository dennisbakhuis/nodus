import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useConfirm } from "../../shared/ConfirmDialog";

/**
 * Ask before leaving with unsaved changes.
 *
 * In-app links are intercepted and confirmed with the shared dialog; closing
 * the tab or reloading uses the browser's own prompt.
 */
export function useUnsavedGuard(dirty: boolean) {
  const confirm = useConfirm();
  const navigate = useNavigate();

  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    async function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const anchor = (event.target as Element | null)?.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      const leave = await confirm({
        title: "Leave without saving?",
        body: "You have unsaved changes in this method. If you leave now they are lost.",
        confirmLabel: "Leave",
        cancelLabel: "Stay",
        danger: true,
      });
      if (leave) navigate(url.pathname + url.search + url.hash);
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, confirm, navigate]);
}

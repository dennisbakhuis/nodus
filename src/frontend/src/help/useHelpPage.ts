import { useEffect, useState } from "react";
import {
  loadHelpPage,
  peekHelpPage,
  type HelpPageContent,
} from "./loadHelpContent";

function same(a: HelpPageContent, b: HelpPageContent): boolean {
  return (
    a.markdown === b.markdown &&
    a.source === b.source &&
    a.updatedAt === b.updatedAt &&
    a.updatedByName === b.updatedByName
  );
}

/**
 * Help page for a slug. Returns the cached or bundled text at once and swaps
 * in the override when it arrives; nothing changes when the two are identical.
 */
export function useHelpPage(slug: string): HelpPageContent {
  const [state, setState] = useState<{ slug: string; page: HelpPageContent }>(
    () => ({ slug, page: peekHelpPage(slug) }),
  );

  useEffect(() => {
    let cancelled = false;
    const known = peekHelpPage(slug);
    setState((current) =>
      current.slug === slug && same(current.page, known)
        ? current
        : { slug, page: known },
    );
    void loadHelpPage(slug).then((page) => {
      if (cancelled) return;
      setState((current) =>
        current.slug === slug && same(current.page, page)
          ? current
          : { slug, page },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  return state.slug === slug ? state.page : peekHelpPage(slug);
}

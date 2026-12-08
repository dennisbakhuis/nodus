import { useEffect, useMemo, useRef, useState } from "react";
import { HelpMarkdown, slugifyHeading } from "../help/HelpMarkdown";
import { useHelpPage } from "../help/useHelpPage";
import { listMethods, getPublishedVersion } from "../api/methods";
import { useFunnelAccess } from "../shared/CapabilityRoute";
import {
  MethodGuideSection,
  PROCESS_SECTION_TITLE,
} from "../funnel/MethodGuideSection";
import type { VersionDetail } from "../funnel/methodTypes";
import { useRadarCycle } from "../shared/RadarCycleContext";
import { SidebarShell } from "../shared/SidebarShell";
import styles from "./GuidePage.module.css";

type Chapter = { id: string; title: string; level: 2 | 3 };

/** Parse `##` / `###` headings from the markdown into a flat chapter list. */
function parseChapters(md: string): Chapter[] {
  const chapters: Chapter[] = [];
  for (const raw of md.split("\n")) {
    const m = /^(#{2,3})\s+(.*)$/.exec(raw.trim());
    if (!m) continue;
    const hashes = m[1] ?? "";
    const title = (m[2] ?? "").trim();
    if (!title) continue;
    chapters.push({
      id: slugifyHeading(title),
      title,
      level: hashes.length === 2 ? 2 : 3,
    });
  }
  return chapters;
}

export function GuidePage() {
  const { setFullBleed } = useRadarCycle();
  useEffect(() => {
    setFullBleed(true);
    return () => setFullBleed(false);
  }, [setFullBleed]);
  const funnel = useFunnelAccess();
  const showFunnel = funnel.canView;
  const source = useHelpPage("guide-methodology").markdown;
  const funnelSource = useHelpPage("guide-funnel").markdown;
  const [published, setPublished] = useState<VersionDetail[]>([]);

  useEffect(() => {
    if (!showFunnel) {
      setPublished([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const methods = await listMethods();
        const loaded = await Promise.all(
          methods
            .filter((m) => m.published_version)
            .map((m) => getPublishedVersion(m.key).catch(() => null)),
        );
        if (!cancelled)
          setPublished(loaded.filter((v): v is VersionDetail => v !== null));
      } catch {
        if (!cancelled) setPublished([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showFunnel]);

  const chapters = useMemo(() => {
    const base = parseChapters(source);
    if (!showFunnel) return base;
    const generated: Chapter[] =
      published.length > 0
        ? [
            {
              id: slugifyHeading(PROCESS_SECTION_TITLE),
              title: PROCESS_SECTION_TITLE,
              level: 2,
            },
            ...published.map(
              (v): Chapter => ({
                id: slugifyHeading(v.method_name),
                title: v.method_name,
                level: 3,
              }),
            ),
          ]
        : [];
    return [...base, ...parseChapters(funnelSource), ...generated];
  }, [showFunnel, published, source, funnelSource]);
  const [activeId, setActiveId] = useState<string>(chapters[0]?.id ?? "");
  const contentRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const headings = chapters
      .map((c) => root.querySelector<HTMLElement>(`#${CSS.escape(c.id)}`))
      .filter((el): el is HTMLElement => el != null);
    if (headings.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // When scrolled to the bottom, a short final chapter can't reach the
        // detection band — highlight it explicitly so the menu stays in sync.
        if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) {
          const last = headings[headings.length - 1];
          if (last) setActiveId(last.id);
          return;
        }
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveId(visible[0].target.id);
      },
      { root, rootMargin: "0px 0px -70% 0px", threshold: 0 },
    );
    headings.forEach((h) => observer.observe(h));

    const onScroll = () => {
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) {
        const last = headings[headings.length - 1];
        if (last) setActiveId(last.id);
      }
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", onScroll);
    };
  }, [chapters]);

  // Keep the highlighted entry visible by nudging only the nav's own scroll.
  useEffect(() => {
    const nav = navRef.current?.parentElement;
    if (!nav || !activeId) return;
    const btn = nav.querySelector<HTMLElement>(
      `[data-chapter-id="${CSS.escape(activeId)}"]`,
    );
    if (!btn) return;
    const navRect = nav.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const margin = 8;
    if (btnRect.top < navRect.top + margin) {
      nav.scrollTop -= navRect.top + margin - btnRect.top;
    } else if (btnRect.bottom > navRect.bottom - margin) {
      nav.scrollTop += btnRect.bottom - (navRect.bottom - margin);
    }
  }, [activeId]);

  function goTo(id: string) {
    const root = contentRef.current;
    const el = root?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveId(id);
    }
  }

  return (
    <div className={styles.shell}>
      <SidebarShell
        widthStorageKey="guide.sidebar.width"
        minWidth={200}
        maxWidth={400}
        initialWidth={240}
      >
        <nav ref={navRef} aria-label="Guide chapters" className={styles.nav}>
          <ul className={styles.navList}>
            {chapters.map((c) => {
              const active = c.id === activeId;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    data-chapter-id={c.id}
                    data-level={c.level}
                    onClick={() => goTo(c.id)}
                    aria-current={active ? "true" : undefined}
                    className={styles.navLink}
                  >
                    {c.title}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </SidebarShell>

      <div ref={contentRef} className={styles.main}>
        <div className={styles.content}>
          <HelpMarkdown source={source} withAnchors />
          {showFunnel && funnelSource && (
            <HelpMarkdown source={funnelSource} withAnchors />
          )}
          {showFunnel && <MethodGuideSection versions={published} />}
        </div>
      </div>
    </div>
  );
}

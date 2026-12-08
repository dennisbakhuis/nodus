import { forwardRef, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../../shared/Button";
import { Icon } from "../../../shared/Icon";
import { AssessmentsTab } from "../AssessmentsTab";
import { useEditor } from "../context";
import { IntakeTab } from "../IntakeTab";
import { TABS, type EditorTab } from "../issues";
import {
  AuthoritiesTab,
  FieldsTab,
  RolesTab,
  SettingsTab,
  TracksTab,
} from "../ListTabs";
import { OverviewTab } from "../OverviewTab";
import { Inspector, selectionTitle, type Selection } from "./Inspector";
import styles from "./Canvas.module.css";

export type SectionTab = Exclude<EditorTab, "flow">;

export const SECTIONS = TABS.filter(
  (t): t is { id: SectionTab; label: string } => t.id !== "flow",
);

const WIDE: SectionTab[] = ["roles", "intake", "assessments", "tracks"];

export function sectionLabel(tab: SectionTab): string {
  return SECTIONS.find((s) => s.id === tab)?.label ?? tab;
}

function SectionView({
  tab,
  keyEditable,
}: {
  tab: SectionTab;
  keyEditable: boolean;
}): ReactNode {
  switch (tab) {
    case "overview":
      return <OverviewTab />;
    case "assessments":
      return <AssessmentsTab />;
    case "fields":
      return <FieldsTab />;
    case "roles":
      return <RolesTab />;
    case "authorities":
      return <AuthoritiesTab />;
    case "tracks":
      return <TracksTab />;
    case "intake":
      return <IntakeTab />;
    case "settings":
      return <SettingsTab keyEditable={keyEditable} />;
  }
}

type Props = {
  selection: Selection | null;
  sections: SectionTab[];
  collapsed: boolean;
  keyEditable: boolean;
  onToggleCollapsed: () => void;
  onBack: () => void;
  onClose: () => void;
  onRemoved: () => void;
  onDuplicate: (id: string) => void;
  onOpenSection: (tab: SectionTab, path: string) => void;
};

const HEADING_ID = "editor-panel-heading";

/**
 * The form of the selected element, or one list of the method, docked to the
 * right of the diagram. Escape goes back one level, then closes the panel.
 */
export const SidePanel = forwardRef<HTMLElement, Props>(function SidePanel(
  {
    selection,
    sections,
    collapsed,
    keyEditable,
    onToggleCollapsed,
    onBack,
    onClose,
    onRemoved,
    onDuplicate,
    onOpenSection,
  },
  ref,
) {
  const { def } = useEditor();
  const section = sections[sections.length - 1] ?? null;
  const selected = selection ? selectionTitle(def, selection) : null;
  const backTo =
    sections.length > 1
      ? sectionLabel(sections[sections.length - 2] as SectionTab)
      : section && selected
        ? selected.title
        : null;
  const title = section
    ? sectionLabel(section)
    : (selected?.title ?? "Nothing selected");
  const kind = section ? "Method settings" : (selected?.kind ?? "");
  const wide = section !== null && WIDE.includes(section);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (target.closest("form, [role='dialog']")) return;
    event.preventDefault();
    if (backTo) onBack();
    else onClose();
  }

  if (collapsed) {
    return (
      <aside
        ref={ref}
        className={styles.sideRail}
        aria-label="Side panel"
        data-editor-panel
      >
        <button
          type="button"
          className={styles.railButton}
          aria-expanded={false}
          aria-label="Show the side panel"
          title="Show the side panel"
          onClick={onToggleCollapsed}
        >
          <Icon name="chevron-left" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      ref={ref}
      className={wide ? styles.sidePanelWide : styles.sidePanel}
      aria-labelledby={HEADING_ID}
      data-editor-panel
      onKeyDown={onKeyDown}
    >
      <div className={styles.sideHead}>
        {backTo && (
          <Button
            variant="ghost"
            size="xs"
            onClick={onBack}
            aria-label={`Back to ${backTo}`}
            title={`Back to ${backTo}`}
          >
            <Icon name="arrow-left" />
            Back
          </Button>
        )}
        <h2 id={HEADING_ID} className={styles.sideTitle} tabIndex={-1}>
          {kind && <span className={styles.inspectorKind}>{kind}</span>}
          <span className={styles.sideTitleText}>{title}</span>
        </h2>
        <span className={styles.sideHeadActions}>
          {(section || selected) && (
            <Button variant="ghost" size="xs" onClick={onClose}>
              Close
            </Button>
          )}
          <button
            type="button"
            className={styles.railButton}
            aria-expanded
            aria-label="Hide the side panel"
            title="Hide the side panel"
            onClick={onToggleCollapsed}
          >
            <Icon name="chevron-right" />
          </button>
        </span>
      </div>
      <div className={styles.sideBody} data-side-body>
        {section ? (
          <SectionView tab={section} keyEditable={keyEditable} />
        ) : (
          <Inspector
            selection={selection}
            onRemoved={onRemoved}
            onDuplicate={onDuplicate}
            onOpenSection={onOpenSection}
          />
        )}
      </div>
    </aside>
  );
});

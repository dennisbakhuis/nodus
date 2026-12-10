import { useMemo, useRef } from "react";
import { Button } from "../shared/Button";
import { useAuth } from "../shared/AuthContext";
import {
  ErrorNote,
  SectionCard,
  useAction,
  type SectionProps,
} from "./ProjectCommonSection";
import { FieldValueLine, ProjectFieldsSection } from "./ProjectFieldsSection";
import { HelpDisclosure } from "./CheckpointHelp";
import { HelpMarkdown } from "../help/HelpMarkdown";
import type { MethodDefinition } from "./methodTypes";
import type { ProjectFieldView, ReadinessItem } from "./projectTypes";
import { advanceProject } from "../api/funnel";
import { CheckpointItem } from "./phase/CheckpointItem";
import { StepItem } from "./phase/StepItem";
import {
  checkpointAnchor,
  defaultViewer,
  deliverableAnchor,
  earlierDeliverables,
  fieldAnchor,
  fieldHomes,
  isFilled,
  itemKey,
  neededItems,
  otherFieldKeys,
  phasePath,
  stepAnchor,
  type PhaseViewer,
} from "./phase/pathModel";
import { usePathOpen } from "./phase/usePathOpen";
import styles from "./ProjectPhase.module.css";

export { revealPathItem, type PhaseViewer } from "./phase/pathModel";

type Props = SectionProps & {
  definition?: MethodDefinition | null;
  /**
   * Who looks at the path. Defaults to `viewerMode`: `editor` when the
   * project can be edited and is not archived, `decider` when an open
   * submission waits for the caller, `reader` otherwise.
   */
  viewer?: PhaseViewer;
};

/**
 * The current phase as one ordered path of steps and checkpoints.
 *
 * The current item is open; done items are one line, later items greyed.
 * Each step carries its own fields and documents, which save as they are
 * filled in; fields bound to no step follow as "Other details". A decider
 * sees evidence lines and their decide action, a reader the status only.
 */
export function ProjectPhaseSection({
  detail,
  apply,
  definition,
  viewer: viewerProp,
}: Props) {
  const phase = detail.current_phase;
  const auth = useAuth();
  const isAdmin = auth.isAdmin || detail.permissions.is_admin;
  const viewer = viewerProp ?? defaultViewer(detail, { isAdmin });
  const { busy, error, run } = useAction();
  const sectionRef = useRef<HTMLDivElement>(null);
  const archived = Boolean(detail.archived_at);
  const readOnly = !detail.permissions.can_edit || archived;
  const editor = viewer === "editor";

  const path = useMemo(() => phasePath(phase), [phase]);
  const homes = useMemo(() => fieldHomes(path, phase.steps), [path, phase]);
  const others = otherFieldKeys(detail, homes);
  const needed = neededItems(detail);
  const earlier = useMemo(
    () =>
      editor ? earlierDeliverables(detail) : new Map<string, ReadinessItem[]>(),
    [detail, editor],
  );
  const stepsByKey = new Map(phase.steps.map((s) => [s.key, s]));
  const checkpointsByKey = new Map(phase.checkpoints.map((c) => [c.key, c]));
  const stepLabels = new Map(phase.steps.map((s) => [s.key, s.label]));
  const current = path.find((i) => i.state === "current");

  const owners = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of path) {
      const key = itemKey(item);
      if (item.kind === "checkpoint") {
        map.set(checkpointAnchor(item.key), key);
        for (const d of earlier.get(item.key) ?? []) {
          map.set(deliverableAnchor(d.step_key!, d.key), key);
        }
        continue;
      }
      map.set(stepAnchor(item.key), key);
      const step = phase.steps.find((s) => s.key === item.key);
      for (const d of step?.deliverables ?? []) {
        map.set(deliverableAnchor(item.key, d.key), key);
      }
    }
    for (const [field, step] of homes) {
      map.set(fieldAnchor(field), itemKey({ kind: "step", key: step }));
    }
    return map;
  }, [path, phase, homes, earlier]);

  const opened = usePathOpen(
    current ? itemKey(current) : null,
    owners,
    sectionRef,
  );

  function targetOf(item: ReadinessItem): string | null {
    if (item.kind === "field") {
      const key = item.field_key ?? item.key;
      if (homes.has(key) || others.includes(key)) return fieldAnchor(key);
      return item.step_key && stepsByKey.has(item.step_key)
        ? stepAnchor(item.step_key)
        : null;
    }
    if (item.kind === "deliverable" && item.step_key) {
      const anchor = deliverableAnchor(item.step_key, item.key);
      return stepsByKey.has(item.step_key) || owners.has(anchor)
        ? anchor
        : null;
    }
    return null;
  }

  const counted = path.filter((i) => !i.optional || i.state === "done");
  const done = counted.filter((i) => i.state === "done").length;
  const canAdvance =
    editor &&
    phase.can_advance_without_checkpoint &&
    detail.permissions.can_advance &&
    !archived;
  const about = [phase.description?.trim(), phase.help?.trim()].some(Boolean);
  const otherFields = others
    .map((key) => detail.fields.find((f) => f.key === key))
    .filter((f): f is ProjectFieldView => Boolean(f));
  const shownOthers = editor
    ? otherFields
    : otherFields.filter((f) => isFilled(detail.field_values[f.key]));

  return (
    <SectionCard
      id="project-phase"
      title={`Current phase: ${phase.label}`}
      count={
        counted.length > 0 ? `${done} of ${counted.length} done` : undefined
      }
    >
      <div ref={sectionRef} className={styles.phase}>
        {about && (
          <HelpDisclosure summary="About this phase">
            {phase.description?.trim() && (
              <p className={styles.disclosureText}>{phase.description}</p>
            )}
            {phase.help?.trim() && (
              <HelpMarkdown source={phase.help} variant="compact" />
            )}
          </HelpDisclosure>
        )}
        {editor && detail.warnings.length > 0 && (
          <div className={styles.warnings}>
            {detail.warnings.map((w) => (
              <p key={w} className={styles.warning}>
                {w}
              </p>
            ))}
          </div>
        )}
        {path.length > 0 ? (
          <ol className={styles.path} aria-label={`Path of ${phase.label}`}>
            {path.map((item) => {
              const key = itemKey(item);
              if (item.kind === "step") {
                const step = stepsByKey.get(item.key)!;
                return (
                  <StepItem
                    key={key}
                    item={item}
                    step={step}
                    open={opened.isOpen(key)}
                    onToggle={() => opened.toggle(key)}
                    viewer={viewer}
                    readOnly={readOnly}
                    homes={homes}
                    stepLabels={stepLabels}
                    needed={needed}
                    onReveal={opened.reveal}
                    detail={detail}
                    apply={apply}
                  />
                );
              }
              const checkpoint = checkpointsByKey.get(item.key)!;
              return (
                <CheckpointItem
                  key={key}
                  item={item}
                  checkpoint={checkpoint}
                  open={opened.isOpen(key)}
                  onToggle={() => opened.toggle(key)}
                  viewer={viewer}
                  definition={definition}
                  isAdmin={isAdmin}
                  readOnly={readOnly}
                  earlier={earlier.get(item.key) ?? []}
                  targetOf={targetOf}
                  onReveal={opened.reveal}
                  detail={detail}
                  apply={apply}
                />
              );
            })}
          </ol>
        ) : (
          <p className={styles.muted}>No steps apply in this phase.</p>
        )}
        {shownOthers.length > 0 && (
          <section
            className={styles.others}
            aria-labelledby="phase-other-details"
          >
            <h3 id="phase-other-details" className={styles.othersTitle}>
              Other details
            </h3>
            {editor ? (
              <ProjectFieldsSection
                detail={detail}
                apply={apply}
                fieldKeys={shownOthers.map((f) => f.key)}
                readOnly={readOnly}
                needed={needed.fields}
              />
            ) : (
              <ul className={styles.valueList}>
                {shownOthers.map((field) => (
                  <li key={field.key}>
                    <FieldValueLine
                      field={field}
                      value={detail.field_values[field.key]}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {canAdvance && (
          <div>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(() => apply(advanceProject(detail.identifier)))
              }
            >
              Move to next phase
            </Button>
          </div>
        )}
        <ErrorNote message={error} />
      </div>
    </SectionCard>
  );
}

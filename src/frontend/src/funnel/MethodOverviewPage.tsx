import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { getPublishedVersion, listMethods } from "../api/methods";
import { HelpFigureProvider } from "../help/HelpFigureContext";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { useAuth } from "../shared/AuthContext";
import { LoadingState } from "../shared/LoadingState";
import { CheckpointGlyph } from "./CheckpointGlyph";
import { Chip } from "./Chip";
import { FunnelView } from "./FunnelView";
import { MethodJourney, phaseToneStyle } from "./MethodJourney";
import { MethodViewer } from "./MethodViewer";
import {
  EFFECT_ICONS,
  EFFECT_TONES,
  RULE_TITLES,
  STOPPING_IS_NORMAL,
  checkpointPlacement,
  checkpointQuestionnaires,
  checkpointRuleSentence,
  isPhaseEnd,
  methodIntroduction,
  objectionWindowText,
  otherOutcomesSentence,
  outcomeSentence,
  partyPhrase,
  phaseSummary,
  questionnaireSummary,
  restrictionLabels,
  routeChosenAt,
  stepsOnlyFor,
  submittedItems,
  versionSentence,
  whoDecidesIntro,
  whoDecidesLabel,
} from "./methodProse";
import type {
  CheckpointRule,
  MethodCheckpoint,
  MethodDefinition,
  MethodPhase,
  MethodStep,
  MethodSummary,
  VersionDetail,
} from "./methodTypes";
import { WhoDecides } from "./WhoDecides";
import styles from "./MethodOverviewPage.module.css";

export const OVERVIEW_TITLE = "How the process works";

const RULE_ORDER: CheckpointRule[] = [
  "authority_decides",
  "team_records",
  "auto_if_safe",
  "objection_window",
];

/** Anchor id of a phase card. */
export function phaseAnchor(phase: Pick<MethodPhase, "key">): string {
  return `phase-${phase.key}`;
}

function Disclosure({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  return (
    <details className={styles.disclosure}>
      <summary>{summary}</summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}

function HelpText({ source }: { source?: string | null }) {
  if (!source?.trim()) return null;
  return <HelpMarkdown source={source} variant="compact" />;
}

function DocumentIcon() {
  return (
    <svg
      width="12"
      height="14"
      viewBox="0 0 12 14"
      aria-hidden="true"
      className={styles.docIcon}
    >
      <path
        d="M1.5 1h6l3 3v9h-9z M7.5 1v3h3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StepItem({
  definition,
  phase,
  step,
  index,
}: {
  definition: MethodDefinition;
  phase: MethodPhase;
  step: MethodStep;
  index: number;
}) {
  const restrictions = restrictionLabels(definition, step);
  const deliverables = step.deliverables ?? [];
  const after = (phase.checkpoints ?? []).filter(
    (c) =>
      !isPhaseEnd(c) &&
      (c.position as { after_step: string }).after_step === step.key,
  );
  return (
    <li className={styles.step}>
      <span className={styles.stepNo} aria-hidden="true">
        {index + 1}
      </span>
      <div className={styles.stepBody}>
        <div className={styles.stepHead}>
          <span className={styles.stepLabel}>{step.label}</span>
          {restrictions.map((r) => (
            <Chip key={r} tone="info">
              {r}
            </Chip>
          ))}
        </div>
        {step.description && (
          <p className={styles.stepText}>{step.description}</p>
        )}
        {deliverables.length > 0 && (
          <ul className={styles.deliverables} aria-label="Deliverables">
            {deliverables.map((d) => (
              <li
                key={d.key}
                className={styles.deliverable}
                title={d.description}
              >
                <DocumentIcon />
                {d.label}
              </li>
            ))}
          </ul>
        )}
        {after.map((c) => (
          <p key={c.key} className={styles.after}>
            <CheckpointGlyph rule={c.rule} size={14} />
            <span>
              Then the checkpoint <a href={`#checkpoint-${c.key}`}>{c.label}</a>
            </span>
          </p>
        ))}
        {step.help?.trim() && (
          <Disclosure summary="About this step">
            <HelpText source={step.help} />
          </Disclosure>
        )}
      </div>
    </li>
  );
}

function CheckpointCard({
  definition,
  phase,
  checkpoint,
}: {
  definition: MethodDefinition;
  phase: MethodPhase;
  checkpoint: MethodCheckpoint;
}) {
  const headingId = useId();
  const restrictions = restrictionLabels(definition, checkpoint);
  const windowText = objectionWindowText(definition, checkpoint);
  const submitted = submittedItems(definition, checkpoint);
  const criteria = checkpoint.form?.criteria ?? [];
  const questionnaires = checkpointQuestionnaires(definition, checkpoint);
  const outcomes = checkpoint.outcomes ?? [];
  return (
    <article
      id={`checkpoint-${checkpoint.key}`}
      className={styles.checkpoint}
      aria-labelledby={headingId}
    >
      <header className={styles.checkpointHead}>
        <CheckpointGlyph
          rule={checkpoint.rule}
          size={24}
          title={RULE_TITLES[checkpoint.rule]}
        />
        <h5 id={headingId} className={styles.checkpointTitle}>
          {checkpoint.label}
        </h5>
        <Chip tone={isPhaseEnd(checkpoint) ? "info" : "neutral"}>
          {checkpointPlacement(phase, checkpoint)}
        </Chip>
        {restrictions.map((r) => (
          <Chip key={r} tone="info">
            {r}
          </Chip>
        ))}
      </header>
      {checkpoint.description && (
        <p className={styles.checkpointText}>{checkpoint.description}</p>
      )}
      <p className={styles.rule}>
        {checkpointRuleSentence(definition, checkpoint)}
      </p>
      <dl className={styles.facts}>
        <div>
          <dt>Who decides</dt>
          <dd>{whoDecidesLabel(definition, checkpoint)}</dd>
        </div>
        <div>
          <dt>How</dt>
          <dd>{RULE_TITLES[checkpoint.rule]}</dd>
        </div>
        {windowText && (
          <div>
            <dt>Objection window</dt>
            <dd>{windowText}</dd>
          </div>
        )}
        {submitted.length > 0 && (
          <div>
            <dt>Your team hands in</dt>
            <dd>{submitted.join(", ")}</dd>
          </div>
        )}
      </dl>
      {questionnaires.map((q) => (
        <div key={q.key} className={styles.assessment}>
          <p className={styles.assessmentName}>
            <span className={styles.kicker}>Self-assessment</span>
            {q.label}
          </p>
          <p className={styles.assessmentText}>
            {questionnaireSummary(definition, q)}
          </p>
          {q.help?.trim() && (
            <Disclosure summary="About this self-assessment">
              <HelpText source={q.help} />
            </Disclosure>
          )}
        </div>
      ))}
      {criteria.length > 0 && (
        <div>
          <p className={styles.kicker}>What is checked</p>
          <ul className={styles.criteria}>
            {criteria.map((c) => (
              <li key={c.key}>
                {c.label}
                {c.description ? `: ${c.description}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {outcomes.length > 0 && (
        <div>
          <p className={styles.kicker}>Possible outcomes</p>
          <ul className={styles.outcomes} aria-label="Possible outcomes">
            {outcomes.map((o) => (
              <li key={o.key}>
                <Chip
                  tone={EFFECT_TONES[o.effect]}
                  icon={EFFECT_ICONS[o.effect]}
                >
                  {o.label}
                </Chip>
                <span className={styles.outcomeText}>
                  {outcomeSentence(definition, phase, checkpoint, o)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {checkpoint.help?.trim() && (
        <Disclosure summary="More about this checkpoint">
          <HelpText source={checkpoint.help} />
        </Disclosure>
      )}
    </article>
  );
}

function PhaseCard({
  definition,
  phase,
  index,
}: {
  definition: MethodDefinition;
  phase: MethodPhase;
  index: number;
}) {
  const headingId = useId();
  const count = definition.phases.length;
  const steps = phase.steps ?? [];
  const checkpoints = [...(phase.checkpoints ?? [])].sort(
    (a, b) => Number(isPhaseEnd(a)) - Number(isPhaseEnd(b)),
  );
  return (
    <section
      id={phaseAnchor(phase)}
      className={styles.phase}
      style={phaseToneStyle(index, count)}
      aria-labelledby={headingId}
    >
      <header className={styles.phaseHead}>
        <span className={styles.phaseNo} aria-hidden="true">
          {index + 1}
        </span>
        <div>
          <p className={styles.eyebrow}>
            Phase {index + 1} of {count}
          </p>
          <h3 id={headingId} className={styles.phaseTitle}>
            {phase.label}
          </h3>
        </div>
      </header>
      <div className={styles.phaseBody}>
        {phase.description && (
          <p className={styles.phaseLead}>{phase.description}</p>
        )}
        <p className={styles.phaseSummary}>{phaseSummary(definition, phase)}</p>
        {phase.help?.trim() && (
          <div className={styles.phaseHelp}>
            <HelpText source={phase.help} />
          </div>
        )}
        {steps.length > 0 && (
          <div className={styles.block}>
            <h4 className={styles.blockTitle}>What you do</h4>
            <ol className={styles.steps}>
              {steps.map((step, i) => (
                <StepItem
                  key={step.key}
                  definition={definition}
                  phase={phase}
                  step={step}
                  index={i}
                />
              ))}
            </ol>
          </div>
        )}
        {checkpoints.length > 0 && (
          <div className={styles.block}>
            <h4 className={styles.blockTitle}>How it ends</h4>
            <div className={styles.checkpoints}>
              {checkpoints.map((c) => (
                <CheckpointCard
                  key={c.key}
                  definition={definition}
                  phase={phase}
                  checkpoint={c}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function RuleLegend({ definition }: { definition: MethodDefinition }) {
  const used = new Set(
    definition.phases.flatMap((p) => (p.checkpoints ?? []).map((c) => c.rule)),
  );
  const rules = RULE_ORDER.filter((r) => used.has(r));
  if (rules.length === 0) return null;
  return (
    <ul className={styles.legend} aria-label="How checkpoints are decided">
      {rules.map((rule) => (
        <li key={rule}>
          <CheckpointGlyph rule={rule} size={16} />
          {RULE_TITLES[rule]}
        </li>
      ))}
    </ul>
  );
}

function JourneySection({ definition }: { definition: MethodDefinition }) {
  const [showDiagram, setShowDiagram] = useState(false);
  const diagramId = useId();
  return (
    <section id="journey" className={styles.section}>
      <h2 className={styles.sectionTitle}>The journey at a glance</h2>
      <MethodJourney
        definition={definition}
        anchorFor={(phase) => `#${phaseAnchor(phase)}`}
      />
      <RuleLegend definition={definition} />
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={showDiagram}
        aria-controls={diagramId}
        onClick={() => setShowDiagram((v) => !v)}
      >
        {showDiagram
          ? "Hide the detailed diagram"
          : "Show the detailed diagram"}
      </button>
      <div id={diagramId} hidden={!showDiagram} className={styles.diagram}>
        {showDiagram && <MethodViewer definition={definition} />}
      </div>
    </section>
  );
}

function WhoDecidesSection({ definition }: { definition: MethodDefinition }) {
  const roles = definition.roles ?? [];
  const authorities = definition.authorities ?? [];
  return (
    <section id="who-decides" className={styles.section}>
      <h2 className={styles.sectionTitle}>Who decides what</h2>
      <p className={styles.prose}>{whoDecidesIntro(definition)}</p>
      <WhoDecides definition={definition} />
      {authorities.length > 0 && (
        <>
          <h3 className={styles.subTitle}>The decision-makers</h3>
          <ul className={styles.cards}>
            {authorities.map((a) => (
              <li key={a.key} className={styles.card}>
                <p className={styles.cardTitle}>{a.label}</p>
                {a.description && (
                  <p className={styles.cardText}>{a.description}</p>
                )}
                {a.help?.trim() && (
                  <Disclosure summary={`More about ${partyPhrase(a.label)}`}>
                    <HelpText source={a.help} />
                  </Disclosure>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {roles.length > 0 && (
        <>
          <h3 className={styles.subTitle}>Roles in a project</h3>
          <ul className={styles.cards}>
            {roles.map((r) => (
              <li key={r.key} className={styles.card}>
                <p className={styles.cardTitle}>{r.label}</p>
                {r.description && (
                  <p className={styles.cardText}>{r.description}</p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function EndingsSection({ definition }: { definition: MethodDefinition }) {
  const ends = definition.end_states ?? [];
  const other = otherOutcomesSentence(definition);
  return (
    <section id="endings" className={styles.section}>
      <h2 className={styles.sectionTitle}>How a project can end</h2>
      {ends.length > 0 && (
        <ul className={styles.cards}>
          {ends.map((end) => (
            <li key={end.key} className={styles.card}>
              <Chip
                tone={end.kind === "completed" ? "success" : "danger"}
                icon={end.kind === "completed" ? "✓" : "■"}
              >
                {end.label}
              </Chip>
              {end.description && (
                <p className={styles.cardText}>{end.description}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className={styles.callout}>{STOPPING_IS_NORMAL}</p>
      {other && <p className={styles.prose}>{other}</p>}
    </section>
  );
}

function TracksSection({ definition }: { definition: MethodDefinition }) {
  const tracks = definition.tracks ?? [];
  const groups = definition.path_groups ?? [];
  return (
    <section id="tracks-routes" className={styles.section}>
      <h2 className={styles.sectionTitle}>
        {tracks.length > 0 && groups.length > 0
          ? "Tracks and routes"
          : tracks.length > 0
            ? "Tracks"
            : "Routes"}
      </h2>
      {tracks.length > 0 && (
        <>
          <p className={styles.prose}>
            A project follows one track. Some steps and checkpoints apply only
            to certain tracks; they are marked with the track&apos;s name.
          </p>
          <ul className={styles.cards}>
            {tracks.map((t) => {
              const only = stepsOnlyFor(definition, "track", t.key);
              return (
                <li key={t.key} className={styles.card}>
                  <Chip tone="info">{t.label}</Chip>
                  {t.description && (
                    <p className={styles.cardText}>{t.description}</p>
                  )}
                  {only.length > 0 && (
                    <p className={styles.cardMeta}>
                      Only on this track: {only.join(", ")}
                    </p>
                  )}
                  {t.help?.trim() && (
                    <Disclosure summary="More about this track">
                      <HelpText source={t.help} />
                    </Disclosure>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {groups.map((group) => {
        const chosenAt = routeChosenAt(definition, group.key);
        return (
          <div key={group.key} className={styles.routeGroup}>
            <h3 className={styles.subTitle}>{group.label}</h3>
            <p className={styles.prose}>
              {group.description ? `${group.description} ` : ""}
              {chosenAt.length > 0
                ? `The route is chosen at ${chosenAt.join(" or ")}. Steps that belong to one route are marked with its name.`
                : "Steps that belong to one route are marked with its name."}
            </p>
            <ul className={styles.cards}>
              {group.paths.map((p) => {
                const only = stepsOnlyFor(definition, "path", p.key);
                return (
                  <li key={p.key} className={styles.card}>
                    <Chip tone="info">{p.label}</Chip>
                    {p.description && (
                      <p className={styles.cardText}>{p.description}</p>
                    )}
                    {only.length > 0 && (
                      <p className={styles.cardMeta}>
                        Only on this route: {only.join(", ")}
                      </p>
                    )}
                    {p.help?.trim() && (
                      <Disclosure summary="More about this route">
                        <HelpText source={p.help} />
                      </Disclosure>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

type TocEntry = { id: string; label: string; level: 1 | 2 };

function tocEntries(definition: MethodDefinition): TocEntry[] {
  const entries: TocEntry[] = [
    { id: "journey", label: "The journey at a glance", level: 1 },
    ...definition.phases.map(
      (p, i): TocEntry => ({
        id: phaseAnchor(p),
        label: `${i + 1}. ${p.label}`,
        level: 2,
      }),
    ),
    { id: "who-decides", label: "Who decides what", level: 1 },
    { id: "endings", label: "How a project can end", level: 1 },
  ];
  if (
    (definition.tracks ?? []).length > 0 ||
    (definition.path_groups ?? []).length > 0
  ) {
    entries.push({ id: "tracks-routes", label: "Tracks and routes", level: 1 });
  }
  return entries;
}

/**
 * The whole published process, generated from its definition.
 *
 * Parameters
 * ----------
 * version
 *     The published version to describe.
 * canEdit
 *     Whether to show the link to the process editor.
 */
export function MethodOverview({
  version,
  canEdit = false,
}: {
  version: VersionDetail;
  canEdit?: boolean;
}) {
  const definition = version.definition;
  const overview = definition.meta.overview?.trim();
  const hasChoices =
    (definition.tracks ?? []).length > 0 ||
    (definition.path_groups ?? []).length > 0;
  return (
    <HelpFigureProvider value={{ method: definition }}>
      <div className={styles.layout}>
        <div className={styles.main}>
          <section className={styles.intro} aria-label="Introduction">
            {overview ? (
              <HelpMarkdown source={overview} />
            ) : (
              <>
                {definition.meta.description && (
                  <p className={styles.lead}>{definition.meta.description}</p>
                )}
                <p className={styles.prose}>{methodIntroduction(definition)}</p>
              </>
            )}
          </section>
          <JourneySection definition={definition} />
          <section className={styles.section} aria-labelledby="phases-title">
            <h2 id="phases-title" className={styles.sectionTitle}>
              Phase by phase
            </h2>
            <div className={styles.phases}>
              {definition.phases.map((phase, i) => (
                <PhaseCard
                  key={phase.key}
                  definition={definition}
                  phase={phase}
                  index={i}
                />
              ))}
            </div>
          </section>
          <WhoDecidesSection definition={definition} />
          <EndingsSection definition={definition} />
          {hasChoices && <TracksSection definition={definition} />}
          <footer className={styles.footer}>
            <p>{versionSentence(version)}</p>
            {canEdit && (
              <Link
                className={styles.editLink}
                to={`/manage/process/${encodeURIComponent(version.method_key)}/edit`}
              >
                Edit this process
              </Link>
            )}
          </footer>
        </div>
        <nav className={styles.toc} aria-label="On this page">
          <p className={styles.tocTitle}>On this page</p>
          <ul>
            {tocEntries(definition).map((entry) => (
              <li
                key={entry.id}
                className={entry.level === 2 ? styles.tocSub : undefined}
              >
                <a href={`#${entry.id}`}>{entry.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </HelpFigureProvider>
  );
}

function usePrintOpensDisclosures(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let opened: HTMLDetailsElement[] = [];
    const before = () => {
      opened = [
        ...(root.current?.querySelectorAll<HTMLDetailsElement>(
          "details:not([open])",
        ) ?? []),
      ];
      for (const el of opened) el.open = true;
    };
    const after = () => {
      for (const el of opened) el.open = false;
      opened = [];
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, [root]);
}

type Load<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; value: T };

/** Page at `/projects/method` that explains the published process. */
export default function MethodOverviewPage() {
  const [params, setParams] = useSearchParams();
  const { isAdmin } = useAuth();
  const rootRef = useRef<HTMLDivElement>(null);
  const [methods, setMethods] = useState<Load<MethodSummary[]>>({
    status: "loading",
  });
  const [version, setVersion] = useState<Load<VersionDetail>>({
    status: "loading",
  });
  usePrintOpensDisclosures(rootRef);

  useEffect(() => {
    let cancelled = false;
    listMethods()
      .then((all) => {
        if (!cancelled) {
          setMethods({
            status: "ready",
            value: all.filter((m) => m.published_version),
          });
        }
      })
      .catch(() => {
        if (!cancelled) setMethods({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const published = methods.status === "ready" ? methods.value : [];
  const wanted = params.get("process");
  const selected =
    published.find((m) => m.key === wanted)?.key ?? published[0]?.key ?? null;

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setVersion({ status: "loading" });
    getPublishedVersion(selected)
      .then((v) => {
        if (!cancelled) setVersion({ status: "ready", value: v });
      })
      .catch(() => {
        if (!cancelled) setVersion({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const ready = version.status === "ready" ? version.value : null;

  useEffect(() => {
    if (!ready || !window.location.hash) return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    document.getElementById(id)?.scrollIntoView?.({ block: "start" });
  }, [ready]);

  const picker =
    published.length > 1 && selected ? (
      <label className={styles.picker}>
        <span>Process</span>
        <select
          value={selected}
          onChange={(e) => {
            const next = new URLSearchParams(params);
            next.set("process", e.target.value);
            setParams(next);
          }}
        >
          {published.map((m) => (
            <option key={m.key} value={m.key}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
    ) : undefined;

  let body: ReactNode;
  if (methods.status === "loading") {
    body = <LoadingState block>Loading the process…</LoadingState>;
  } else if (methods.status === "error" || version.status === "error") {
    body = (
      <p className={styles.state} role="alert">
        The process could not be loaded. Try again later.
      </p>
    );
  } else if (published.length === 0) {
    body = (
      <div className={styles.state} role="status">
        <p>No process has been published yet, so there is nothing to show.</p>
        {isAdmin ? (
          <p>
            <Link to="/manage/process">Publish a process in Manage</Link>
          </p>
        ) : (
          <p>An administrator can publish one.</p>
        )}
      </div>
    );
  } else if (!ready || ready.method_key !== selected) {
    body = <LoadingState block>Loading the process…</LoadingState>;
  } else {
    body = <MethodOverview version={ready} canEdit={isAdmin} />;
  }

  const intro =
    ready && ready.method_key === selected ? ready.method_name : undefined;

  return (
    <div ref={rootRef} className={styles.page}>
      <FunnelView title={OVERVIEW_TITLE} intro={intro} action={picker}>
        {body}
      </FunnelView>
    </div>
  );
}

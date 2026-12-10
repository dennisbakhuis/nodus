import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { getProject } from "../api/funnel";
import { getVersion } from "../api/methods";
import { EmptyState } from "../shared/EmptyState";
import { LoadingState } from "../shared/LoadingState";
import { Button } from "../shared/Button";
import { useAuth } from "../shared/AuthContext";
import { HowThisWorks } from "./HowThisWorks";
import { ExplainSwitch } from "./InfoToggle";
import { JourneyStepper } from "./JourneyStepper";
import { NextStepCard, ProjectRecord } from "./NextStepCard";
import { ProcessMapDialog } from "./ProcessMapDialog";
import { ProjectActionsSection } from "./ProjectActionsSection";
import { ProjectActivitySection } from "./ProjectActivitySection";
import { ProjectAskSection } from "./ProjectAskSection";
import { SectionCard, type ApplyMutation } from "./ProjectCommonSection";
import { ProjectDecisionsSection } from "./ProjectDecisionsSection";
import { ProjectHeaderSection } from "./ProjectHeaderSection";
import { ProjectLinksSection } from "./ProjectLinksSection";
import { ProjectPrioritiesSection } from "./ProjectPrioritiesSection";
import { ProjectPhaseSection } from "./ProjectPhaseSection";
import { ProjectTeamSection } from "./ProjectTeamSection";
import { WhoDecides } from "./WhoDecides";
import type { MethodDefinition } from "./methodTypes";
import type { ProjectDetail } from "./projectTypes";
import { useProjectEvents } from "./useProjectEvents";
import { viewerMode } from "./viewerMode";
import styles from "./ProjectPage.module.css";
import { projectsPath } from "./paths";

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; detail: ProjectDetail }
  | { kind: "not_found" }
  | { kind: "no_access" }
  | { kind: "error"; message: string };

/** The project page at `/projects/:identifier`. */
export function ProjectPage() {
  const { identifier = "" } = useParams<{ identifier: string }>();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [definition, setDefinition] = useState<MethodDefinition | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const { isAdmin } = useAuth();
  const closeMap = useCallback(() => setMapOpen(false), []);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    getProject(identifier)
      .then((detail) => {
        if (!cancelled) setState({ kind: "ready", detail });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 404) {
          setState({ kind: "not_found" });
        } else if (
          e instanceof ApiError &&
          (e.status === 403 || e.status === 401)
        ) {
          setState({ kind: "no_access" });
        } else {
          setState({
            kind: "error",
            message:
              e instanceof Error ? e.message : "Failed to load the project",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [identifier]);

  const methodKey = state.kind === "ready" ? state.detail.method.key : null;
  const methodVersion =
    state.kind === "ready" ? state.detail.method.version : null;
  useEffect(() => {
    if (methodKey === null || methodVersion === null) return;
    let cancelled = false;
    getVersion(methodKey, methodVersion)
      .then((v) => {
        if (!cancelled) setDefinition(v.definition);
      })
      .catch(() => {
        if (!cancelled) setDefinition(null);
      });
    return () => {
      cancelled = true;
    };
  }, [methodKey, methodVersion]);

  const activity = useProjectEvents(
    state.kind === "ready" ? state.detail.identifier : null,
    state.kind === "ready" ? state.detail.updated_at : "",
  );

  const { hash } = useLocation();
  const ready = state.kind === "ready";
  useEffect(() => {
    if (!ready || !hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView?.();
  }, [ready, hash]);

  const apply: ApplyMutation = useCallback(async (mutation) => {
    const next = await mutation;
    setState({ kind: "ready", detail: next });
    return next;
  }, []);

  const breadcrumb = (
    <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
      <Link to={projectsPath()}>Projects</Link>
      <span aria-hidden="true">›</span>
      <span>{identifier}</span>
    </nav>
  );
  const topBar = (
    <div className={styles.topBar}>
      {breadcrumb}
      <ExplainSwitch />
    </div>
  );

  if (state.kind === "loading") {
    return (
      <div className={styles.page}>
        {topBar}
        <LoadingState block>Loading project…</LoadingState>
      </div>
    );
  }
  if (state.kind !== "ready") {
    const message =
      state.kind === "not_found"
        ? `Project ${identifier} was not found.`
        : state.kind === "no_access"
          ? "You do not have access to projects."
          : state.message;
    return (
      <div className={styles.page}>
        {topBar}
        <EmptyState>{message}</EmptyState>
      </div>
    );
  }

  const { detail } = state;
  const viewer = viewerMode(detail, { isAdmin });
  const sectionProps = { detail, apply };
  const ended = Boolean(detail.record);
  return (
    <div className={styles.page}>
      {topBar}
      <ProjectHeaderSection {...sectionProps} viewer={viewer} />
      {ended ? (
        <ProjectRecord detail={detail} />
      ) : (
        <NextStepCard {...sectionProps} definition={definition} />
      )}
      <SectionCard
        id="project-phases"
        prominent
        title="Where the project is"
        actions={
          <Button size="sm" variant="ghost" onClick={() => setMapOpen(true)}>
            Show the whole process
          </Button>
        }
      >
        <JourneyStepper
          phases={detail.phases}
          currentKey={detail.phase_key}
          definition={definition}
          status={detail.status}
          summary={false}
        />
        <div className={styles.disclosures}>
          {definition && (
            <details className={styles.disclosure}>
              <summary>Who decides</summary>
              <WhoDecides
                definition={definition}
                currentPhaseKey={detail.phase_key}
              />
            </details>
          )}
          <HowThisWorks />
        </div>
      </SectionCard>
      <div className={styles.layout}>
        <div className={styles.workColumn}>
          {!ended && <ProjectAskSection {...sectionProps} viewer={viewer} />}
          <ProjectPhaseSection
            {...sectionProps}
            definition={definition}
            viewer={viewer}
          />
          <ProjectActionsSection {...sectionProps} />
        </div>
        <div className={styles.contextColumn}>
          <ProjectTeamSection {...sectionProps} viewer={viewer} />
          <ProjectPrioritiesSection {...sectionProps} />
          <ProjectLinksSection {...sectionProps} />
          <ProjectDecisionsSection
            {...sectionProps}
            events={activity.events}
            viewer={viewer}
          />
          <ProjectActivitySection
            activity={activity}
            decisions={detail.decisions}
          />
        </div>
      </div>
      <ProcessMapDialog
        open={mapOpen}
        onClose={closeMap}
        definition={definition}
        currentPhaseKey={detail.phase_key}
        paths={detail.paths}
        trackLabel={detail.track_label}
        trackKey={detail.track_key}
      />
    </div>
  );
}

export default ProjectPage;

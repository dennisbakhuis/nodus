import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { getProject } from "../api/funnel";
import { getVersion } from "../api/methods";
import { EmptyState } from "../shared/EmptyState";
import { LoadingState } from "../shared/LoadingState";
import { ProjectStateBanners } from "./CheckpointStateBanner";
import { PhaseBar } from "./PhaseBar";
import { ProjectActionsSection } from "./ProjectActionsSection";
import { ProjectActivitySection } from "./ProjectActivitySection";
import { ProjectAskSection } from "./ProjectAskSection";
import { SectionCard, type ApplyMutation } from "./ProjectCommonSection";
import { ProjectDecisionsSection } from "./ProjectDecisionsSection";
import { ProjectHeaderSection } from "./ProjectHeaderSection";
import { ProjectLinksSection } from "./ProjectLinksSection";
import { ProjectPhaseSection } from "./ProjectPhaseSection";
import { ProjectTeamSection } from "./ProjectTeamSection";
import type { MethodDefinition } from "./methodTypes";
import type { ProjectDetail } from "./projectTypes";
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

  if (state.kind === "loading") {
    return (
      <div className={styles.page}>
        {breadcrumb}
        <LoadingState block>Loading project…</LoadingState>
      </div>
    );
  }
  if (state.kind !== "ready") {
    const message =
      state.kind === "not_found"
        ? `Project ${identifier} was not found.`
        : state.kind === "no_access"
          ? "You do not have access to the funnel."
          : state.message;
    return (
      <div className={styles.page}>
        {breadcrumb}
        <EmptyState>{message}</EmptyState>
      </div>
    );
  }

  const { detail } = state;
  const sectionProps = { detail, apply };
  return (
    <div className={styles.page}>
      {breadcrumb}
      {detail.archived_at && (
        <p className={styles.warning}>
          This project is archived and read-only.
        </p>
      )}
      <ProjectStateBanners {...sectionProps} />
      <ProjectHeaderSection {...sectionProps} />
      <ProjectAskSection {...sectionProps} />
      <SectionCard id="project-phases" title="Phases">
        <PhaseBar
          phases={detail.phases}
          currentKey={detail.phase_key}
          decisions={detail.decisions}
          nextCheckpoint={detail.next_checkpoint}
          definition={definition}
        />
      </SectionCard>
      <ProjectPhaseSection {...sectionProps} definition={definition} />
      <ProjectActionsSection {...sectionProps} />
      <ProjectTeamSection {...sectionProps} />
      <ProjectLinksSection {...sectionProps} />
      <ProjectDecisionsSection {...sectionProps} />
      <ProjectActivitySection identifier={detail.identifier} />
    </div>
  );
}

export default ProjectPage;

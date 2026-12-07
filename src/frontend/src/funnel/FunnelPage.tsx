import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getMyWork } from "../api/funnel";
import { getPublishedVersion, listMethods } from "../api/methods";
import { useAddAction } from "../shared/AddActionContext";
import { useAuth } from "../shared/AuthContext";
import { useRadarCycle } from "../shared/RadarCycleContext";
import { Board } from "./Board";
import { DecisionsView } from "./DecisionsView";
import { CreateProjectDialog } from "./CreateProjectDialog";
import { FunnelSidebar, type MethodOption } from "./FunnelSidebar";
import {
  filtersFromParams,
  filtersToParams,
  hasActiveFilters,
  resetFilters,
  resolveView,
  viewBadges,
  type FunnelFilters,
  type FunnelView,
} from "./funnelFilters";
import type { MethodDefinition } from "./methodTypes";
import { MyWork } from "./MyWork";
import { ProjectTable } from "./ProjectTable";
import { ProposalsView } from "./ProposalsView";
import { RadarLinksView } from "./RadarLinksView";
import type { MyWork as MyWorkData, ProjectSort } from "./projectTypes";
import { projectPath, proposePath } from "./paths";

/** The funnel tab: sidebar with view switch and filters, and the chosen view. */
export function FunnelPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isWriter } = useAuth();
  const { setFullBleed } = useRadarCycle();
  const { setTarget: setAddTarget } = useAddAction();
  const filters = useMemo(
    () => filtersFromParams(searchParams),
    [searchParams],
  );

  const [methods, setMethods] = useState<MethodOption[]>([]);
  const [definition, setDefinition] = useState<MethodDefinition | null>(null);
  const [myWork, setMyWork] = useState<MyWorkData | null>(null);
  const [myWorkLoading, setMyWorkLoading] = useState(true);
  const [myWorkError, setMyWorkError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    setFullBleed(true);
    return () => setFullBleed(false);
  }, [setFullBleed]);

  useEffect(() => {
    let cancelled = false;
    listMethods()
      .then((rows) => {
        if (cancelled) return;
        setMethods(
          rows
            .filter((m) => m.published_version !== null)
            .map((m) => ({ key: m.key, name: m.name })),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getMyWork()
        .then((data) => {
          if (cancelled) return;
          setMyWork(data);
          setMyWorkError(null);
        })
        .catch((e: unknown) => {
          if (!cancelled) {
            setMyWorkError(
              e instanceof Error ? e.message : "Failed to load your work",
            );
          }
        })
        .finally(() => {
          if (!cancelled) setMyWorkLoading(false);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
    };
  }, []);

  const effectiveMethod =
    filters.method || (methods.length === 1 ? methods[0]?.key : "");

  useEffect(() => {
    if (!effectiveMethod) {
      setDefinition(null);
      return;
    }
    let cancelled = false;
    getPublishedVersion(effectiveMethod)
      .then((v) => {
        if (!cancelled) setDefinition(v.definition);
      })
      .catch(() => {
        if (!cancelled) setDefinition(null);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveMethod]);

  useEffect(() => {
    setAddTarget(
      isWriter
        ? { onClick: () => setCreateOpen(true), label: "Add a project" }
        : {
            onClick: () => navigate(proposePath()),
            label: "Propose a project",
          },
    );
    return () => setAddTarget(null);
  }, [isWriter, navigate, setAddTarget]);

  const update = useCallback(
    (patch: Partial<FunnelFilters>, replace = false) => {
      setSearchParams(filtersToParams({ ...filters, ...patch }), { replace });
    },
    [filters, setSearchParams],
  );

  const resolved = resolveView(filters, myWorkLoading ? null : myWork);
  const view: FunnelView = resolved === "radar" && !isWriter ? "all" : resolved;
  const waitingForDefault =
    !filters.view && !hasActiveFilters(filters) && myWorkLoading;

  return (
    <div
      style={{
        display: "flex",
        flex: 1,
        minHeight: 0,
        height: "100%",
        overflow: "hidden",
        background: "var(--color-page-background)",
        fontFamily: "var(--font-family)",
      }}
    >
      <FunnelSidebar
        filters={filters}
        view={view}
        methods={methods}
        definition={definition}
        badges={viewBadges(myWork)}
        onViewChange={(next) => update({ view: next })}
        onChange={update}
        onReset={() => update(resetFilters(filters))}
      />
      <div
        style={{
          flex: 1,
          minWidth: 0,
          overflow: view === "board" ? "hidden" : "auto",
        }}
      >
        {view === "my-work" ? (
          <MyWork data={myWork} loading={myWorkLoading} error={myWorkError} />
        ) : view === "decisions" ? (
          <DecisionsView />
        ) : view === "proposals" ? (
          <ProposalsView />
        ) : view === "radar" ? (
          <RadarLinksView />
        ) : waitingForDefault ? null : view === "board" ? (
          <Board
            filters={filters}
            method={effectiveMethod ?? ""}
            definition={definition}
            isWriter={isWriter}
            needsMethod={methods.length > 1 && !filters.method}
          />
        ) : (
          <ProjectTable
            filters={filters}
            onSortChange={(sort: ProjectSort) => update({ sort }, true)}
          />
        )}
      </div>
      <CreateProjectDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        methods={methods}
        defaultMethod={filters.method}
        onCreated={(identifier) => {
          setCreateOpen(false);
          navigate(projectPath(identifier));
        }}
      />
    </div>
  );
}

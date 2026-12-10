import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getFunnelSummary, getMyWork } from "../api/funnel";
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
  pickDefaultMethod,
  resetFilters,
  resolveView,
  mySentProposals,
  viewBadges,
  type FunnelFilters,
  type FunnelView,
} from "./funnelFilters";
import type { MethodDefinition } from "./methodTypes";
import { MyWork } from "./MyWork";
import { ProjectTable } from "./ProjectTable";
import { ProposalsView } from "./ProposalsView";
import { RadarLinksView } from "./RadarLinksView";
import { proposalsViewNeeded, startLabel } from "./proposalTypes";
import { useIntakeMethods } from "./useStartLabel";
import type {
  FunnelSummaryMethod,
  MyWork as MyWorkData,
  ProjectSort,
} from "./projectTypes";
import { LoadingState } from "../shared/LoadingState";
import styles from "./FunnelPage.module.css";
import { projectPath, proposePath } from "./paths";

const PortfolioOverview = lazy(() => import("./overview/PortfolioOverview"));

/** The funnel tab: sidebar with view switch and filters, and the chosen view. */
export function FunnelPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isWriter, isAdmin } = useAuth();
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
  const [summary, setSummary] = useState<FunnelSummaryMethod[]>([]);
  const [methodsReady, setMethodsReady] = useState(false);
  const [methodsFailed, setMethodsFailed] = useState(false);
  const [summaryReady, setSummaryReady] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const intake = useIntakeMethods();
  const entryLabel = startLabel(intake.methods);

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
      .catch(() => {
        if (!cancelled) setMethodsFailed(true);
      })
      .finally(() => {
        if (!cancelled) setMethodsReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getFunnelSummary()
      .then((data) => {
        if (!cancelled) setSummary(data.methods);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setSummaryReady(true);
      });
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

  const resolved = resolveView(filters, myWorkLoading ? null : myWork);
  const view: FunnelView = resolved === "radar" && !isWriter ? "all" : resolved;
  const waitingForDefault =
    !filters.view && !hasActiveFilters(filters) && myWorkLoading;

  const defaultBoardMethod = useMemo(
    () =>
      pickDefaultMethod(
        summary,
        methods.map((m) => m.key),
      ),
    [summary, methods],
  );
  const effectiveMethod =
    filters.method ||
    (methods.length === 1
      ? (methods[0]?.key ?? "")
      : view === "board" || view === "overview"
        ? defaultBoardMethod
        : "");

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
      entryLabel
        ? {
            onClick: () => navigate(proposePath()),
            label: entryLabel,
            text: entryLabel,
          }
        : null,
    );
    return () => setAddTarget(null);
  }, [entryLabel, navigate, setAddTarget]);

  const update = useCallback(
    (patch: Partial<FunnelFilters>, replace = false) => {
      setSearchParams(filtersToParams({ ...filters, ...patch }), { replace });
    },
    [filters, setSearchParams],
  );

  return (
    <div className={styles.page}>
      <FunnelSidebar
        filters={filters}
        view={view}
        methods={methods}
        effectiveMethod={effectiveMethod}
        definition={definition}
        badges={viewBadges(myWork)}
        showProposals={
          view === "proposals" ||
          proposalsViewNeeded(intake.methods, intake.failed, {
            sent: mySentProposals(myWork),
            proposals_to_validate: myWork?.counts.proposals_to_validate,
          })
        }
        onViewChange={(next) => update({ view: next })}
        onChange={update}
        onReset={() => update(resetFilters(filters))}
      />
      <div className={styles.content}>
        {view === "my-work" ? (
          <MyWork
            data={myWork}
            loading={myWorkLoading}
            error={myWorkError}
            startLabel={entryLabel}
          />
        ) : view === "decisions" ? (
          <DecisionsView />
        ) : view === "proposals" ? (
          <ProposalsView />
        ) : view === "radar" ? (
          <RadarLinksView />
        ) : view === "overview" ? (
          <Suspense
            fallback={<LoadingState block>Loading overview…</LoadingState>}
          >
            <PortfolioOverview methodKey={effectiveMethod || null} />
          </Suspense>
        ) : waitingForDefault ? null : view === "board" ? (
          methodsReady &&
          summaryReady && (
            <Board
              filters={filters}
              method={effectiveMethod}
              definition={definition}
              summary={summary}
            />
          )
        ) : (
          <ProjectTable
            filters={filters}
            onSortChange={(sort: ProjectSort) => update({ sort }, true)}
            startLabel={entryLabel}
            onAddWithoutQuestions={
              isAdmin ? () => setCreateOpen(true) : undefined
            }
          />
        )}
      </div>
      {isAdmin && (
        <CreateProjectDialog
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          methods={methods}
          loading={!methodsReady}
          loadFailed={methodsFailed}
          defaultMethod={filters.method}
          onCreated={(identifier) => {
            setCreateOpen(false);
            navigate(projectPath(identifier));
          }}
        />
      )}
    </div>
  );
}

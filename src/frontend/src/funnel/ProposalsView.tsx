import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { getIntake, listProposals } from "../api/proposals";
import { useAuth } from "../shared/AuthContext";
import { LoadingState } from "../shared/LoadingState";
import { StatusBanner } from "../shared/StatusBanner";
import { FunnelView, ViewEmpty } from "./FunnelView";
import { ProposalCard } from "./ProposalCard";
import { ProposalValidateDialog } from "./ProposalValidateDialog";
import { startLabel, type IntakeMethod, type Proposal } from "./proposalTypes";
import styles from "./Proposals.module.css";
import { proposePath } from "./paths";

type Validation = { proposal: Proposal; mode: "accept" | "decline" } | null;

/** Funnel view "Proposals": my proposals, and for writers those to validate. */
export function ProposalsView() {
  const { isWriter, isAdmin } = useAuth();
  const location = useLocation();
  const canValidate = isWriter || isAdmin;
  const [mine, setMine] = useState<Proposal[]>([]);
  const [toValidate, setToValidate] = useState<Proposal[]>([]);
  const [methods, setMethods] = useState<IntakeMethod[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<Validation>(null);
  const [notice, setNotice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  );

  const load = useCallback(async () => {
    try {
      const [own, waiting] = await Promise.all([
        listProposals({ mine: true }),
        canValidate
          ? listProposals({ status: "submitted" })
          : Promise.resolve({ items: [], total: 0 }),
      ]);
      setMine(own.items);
      setToValidate(
        [...waiting.items].sort((a, b) =>
          (a.submitted_at ?? a.created_at).localeCompare(
            b.submitted_at ?? b.created_at,
          ),
        ),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load proposals");
    } finally {
      setLoading(false);
    }
  }, [canValidate]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    getIntake()
      .then((data) => setMethods(data.methods))
      .catch(() => undefined);
  }, []);

  const questionTexts = useMemo(() => {
    const texts: Record<string, string> = {};
    for (const method of methods ?? []) {
      for (const q of method.intake?.questions ?? []) texts[q.key] = q.text;
    }
    return texts;
  }, [methods]);

  const trackLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const method of methods ?? []) {
      for (const t of method.tracks) labels[t.key] = t.label;
    }
    return labels;
  }, [methods]);

  function handleDone(done: Proposal) {
    setValidation(null);
    setNotice(
      done.status === "accepted"
        ? `Accepted "${done.title}". ${done.proposer.name} is the project lead of the new project.`
        : `Declined "${done.title}".`,
    );
    void load();
  }

  const entryLabel = startLabel(methods);

  if (loading) return <LoadingState block />;

  return (
    <FunnelView
      title="Proposals"
      width="text"
      intro="Ideas waiting to become projects, and the ones you proposed."
    >
      <StatusBanner variant="error" message={error} />
      <StatusBanner
        variant="success"
        message={notice}
        onDismiss={() => setNotice(null)}
      />

      {canValidate && (
        <section aria-label="To validate" className={styles.section}>
          <h2 className={styles.sectionHead}>
            To validate
            <span className={styles.badge}>{toValidate.length}</span>
          </h2>
          {toValidate.length === 0 ? (
            <ViewEmpty title="Nothing waits for validation.">
              Proposals that people submit appear here until you accept or
              decline them.
            </ViewEmpty>
          ) : (
            toValidate.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                questionTexts={questionTexts}
                trackLabels={trackLabels}
                onAccept={(proposal) =>
                  setValidation({ proposal, mode: "accept" })
                }
                onDecline={(proposal) =>
                  setValidation({ proposal, mode: "decline" })
                }
              />
            ))
          )}
        </section>
      )}

      <section aria-label="My proposals" className={styles.section}>
        <h2 className={styles.sectionHead}>
          My proposals
          <span className={styles.badge}>{mine.length}</span>
        </h2>
        {mine.length === 0 ? (
          <ViewEmpty
            title="You have not proposed anything yet."
            action={
              entryLabel && (
                <Link to={proposePath()} className="nd-action">
                  {entryLabel}
                </Link>
              )
            }
          >
            Ideas you propose appear here with their status.
          </ViewEmpty>
        ) : (
          mine.map((p) => (
            <ProposalCard
              key={p.id}
              proposal={p}
              questionTexts={questionTexts}
              trackLabels={trackLabels}
            />
          ))
        )}
      </section>

      <ProposalValidateDialog
        proposal={validation?.proposal ?? null}
        mode={validation?.mode ?? "accept"}
        methods={methods ?? []}
        onClose={() => setValidation(null)}
        onDone={handleDone}
      />
    </FunnelView>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { ApiError } from "../api/client";
import { searchPersonOptions } from "../api/funnel";
import {
  createProposal,
  getIntake,
  getProposal,
  patchProposal,
  resubmitProposal,
  submitProposal,
  triageProposal,
  withdrawProposal,
} from "../api/proposals";
import { Button } from "../shared/Button";
import { EmptyState } from "../shared/EmptyState";
import { Input } from "../shared/Input";
import { LoadingState } from "../shared/LoadingState";
import { getPublishedVersion } from "../api/methods";
import { Select } from "../shared/Select";
import { StatusBanner } from "../shared/StatusBanner";
import { ProposalCard } from "./ProposalCard";
import { SimilarItems } from "./SimilarItems";
import type {
  IntakeAnswers,
  IntakeMethod,
  ProcessInfo,
  Proposal,
  ProposalBody,
  TriageResult,
} from "./proposalTypes";
import type { PersonOption } from "./projectTypes";
import { TriageForm } from "./TriageForm";
import styles from "./Proposals.module.css";
import { funnelViewPath, projectsPath, proposalPath } from "./paths";

const TRIAGE_DELAY_MS = 300;
const SEARCH_DELAY_MS = 200;

type TechnologyRef = { id: string; name: string };

type Errors = Partial<
  Record<"method" | "title" | "summary" | "relevance" | "justification", string>
>;

function detailOf(error: unknown): string {
  const detail = (error as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  return error instanceof Error ? error.message : "Could not save the proposal";
}

type FormProps = {
  methods: IntakeMethod[];
  processInfo: Record<string, ProcessInfo>;
  proposal: Proposal | null;
  technology: TechnologyRef | null;
  notice: string | null;
};

const NEXT_STEPS = [
  "You describe the idea.",
  "A curator checks that it fits.",
  "If it fits, it becomes a project in the first phase and you become its owner.",
];

function phaseCountText(count: number): string {
  return count === 1 ? "1 phase" : `${count} phases`;
}

type PickerProps = {
  methods: IntakeMethod[];
  processInfo: Record<string, ProcessInfo>;
  value: string;
  error?: string;
  onChange: (key: string) => void;
};

function ProcessPicker({
  methods,
  processInfo,
  value,
  error,
  onChange,
}: PickerProps) {
  return (
    <fieldset className={styles.processPicker}>
      <legend className={styles.cardTitle}>Choose a process</legend>
      <div className={styles.processGrid}>
        {methods.map((m) => {
          const info = processInfo[m.key];
          const selected = value === m.key;
          return (
            <label
              key={m.key}
              className={`${styles.processCard} ${selected ? styles.processSelected : ""}`}
            >
              <input
                type="radio"
                name="process"
                className={styles.processRadio}
                checked={selected}
                onChange={() => onChange(m.key)}
              />
              <span className={styles.processName}>{m.name}</span>
              {info?.description && (
                <span className={styles.help}>{info.description}</span>
              )}
              {info && info.phases.length > 0 && (
                <span className={styles.help}>
                  {phaseCountText(info.phases.length)}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {error && (
        <p role="alert" className={styles.fieldError}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

function WhatHappensNext({ info }: { info: ProcessInfo | undefined }) {
  return (
    <section className={styles.card} aria-label="What happens next">
      <h2 className={styles.cardTitle}>What happens next</h2>
      {info && info.phases.length > 0 && (
        <ol className={styles.phaseStrip} aria-label="Phases of the process">
          {info.phases.map((phase, index) => {
            const tone = Math.min(index, 4) + 1;
            return (
              <li
                key={phase.key}
                className={styles.phaseStep}
                style={{
                  background: `var(--color-funnel-phase-${tone})`,
                  color: `var(--color-funnel-phase-${tone}-text)`,
                }}
              >
                {phase.label}
              </li>
            );
          })}
        </ol>
      )}
      <ol className={styles.nextList}>
        {NEXT_STEPS.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ol>
    </section>
  );
}

function ProposeForm({
  methods,
  processInfo,
  proposal,
  technology,
  notice,
}: FormProps) {
  const navigate = useNavigate();
  const [methodKey, setMethodKey] = useState(
    proposal?.method_key ?? (methods.length === 1 ? methods[0]!.key : ""),
  );
  const [answers, setAnswers] = useState<IntakeAnswers>(
    proposal?.intake_answers ?? {},
  );
  const [result, setResult] = useState<TriageResult | null>(
    proposal?.computed_result ?? null,
  );
  const [checking, setChecking] = useState(false);
  const [justification, setJustification] = useState(
    proposal?.justification ?? "",
  );
  const [title, setTitle] = useState(proposal?.title ?? "");
  const [summary, setSummary] = useState(proposal?.summary ?? "");
  const [division, setDivision] = useState(proposal?.division ?? "");
  const [trackKey, setTrackKey] = useState(proposal?.suggested_track_key ?? "");
  const [trackTouched, setTrackTouched] = useState(
    Boolean(proposal?.suggested_track_key),
  );
  const [ownerText, setOwnerText] = useState(
    proposal?.business_owner?.name ?? "",
  );
  const [ownerPersonId, setOwnerPersonId] = useState<string | null>(
    proposal?.business_owner?.person_id ?? null,
  );
  const [options, setOptions] = useState<PersonOption[]>([]);
  const [relevance, setRelevance] = useState(
    proposal?.technology?.relevance ?? "",
  );
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(notice);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<Proposal | null>(null);
  const searchSeq = useRef(0);
  const triageSeq = useRef(0);

  const method = methods.find((m) => m.key === methodKey) ?? null;
  const questions = method?.intake?.questions ?? [];
  const tech: TechnologyRef | null = proposal?.technology
    ? { id: proposal.technology.technology_id, name: proposal.technology.name }
    : technology;

  const answeredKeys = useMemo(
    () =>
      Object.keys(answers)
        .filter((k) => answers[k] !== null)
        .join(","),
    [answers],
  );

  useEffect(() => {
    if (!method?.intake || answeredKeys === "") {
      return;
    }
    const seq = ++triageSeq.current;
    setChecking(true);
    const timer = setTimeout(() => {
      triageProposal({ method_key: methodKey, answers })
        .then((next) => {
          if (seq !== triageSeq.current) return;
          setResult(next);
          if (next.kind === "track" && next.track_key && !trackTouched) {
            setTrackKey(next.track_key);
          }
        })
        .catch(() => {
          if (seq === triageSeq.current) setResult(null);
        })
        .finally(() => {
          if (seq === triageSeq.current) setChecking(false);
        });
    }, TRIAGE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, methodKey]);

  useEffect(() => {
    const text = ownerText.trim();
    if (ownerPersonId || text.length < 2) {
      setOptions([]);
      return;
    }
    const seq = ++searchSeq.current;
    const timer = setTimeout(() => {
      searchPersonOptions(text)
        .then((rows) => {
          if (seq === searchSeq.current) setOptions(rows);
        })
        .catch(() => {
          if (seq === searchSeq.current) setOptions([]);
        });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ownerText, ownerPersonId]);

  function changeMethod(key: string) {
    setMethodKey(key);
    setAnswers({});
    setResult(null);
    setTrackKey("");
    setTrackTouched(false);
  }

  function buildBody(): ProposalBody {
    const body: ProposalBody = {
      title: title.trim(),
      summary: summary.trim(),
      division: division.trim() || null,
      business_owner_person_id: ownerPersonId,
      business_owner_name: ownerPersonId ? null : ownerText.trim() || null,
      suggested_track_key: trackKey || null,
      intake_answers: answers,
    };
    if (methodKey) body.method_key = methodKey;
    if (tech) {
      body.technology_id = tech.id;
      body.relevance = relevance.trim();
    }
    return body;
  }

  async function persist(): Promise<Proposal> {
    const body = buildBody();
    return proposal ? patchProposal(proposal.id, body) : createProposal(body);
  }

  async function saveDraft() {
    const next: Errors = {};
    if (!methodKey) next.method = "Choose a process";
    if (!title.trim()) next.title = "Title is required";
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await persist();
      if (proposal) {
        setInfo("Draft saved");
        setBusy(false);
      } else {
        navigate(proposalPath(saved.id), {
          replace: true,
          state: { notice: "Draft saved" },
        });
      }
    } catch (e) {
      setError(detailOf(e));
      setBusy(false);
    }
  }

  async function submit() {
    const next: Errors = {};
    if (!methodKey) next.method = "Choose a process";
    if (!title.trim()) next.title = "Title is required";
    if (!summary.trim()) next.summary = "Summary is required";
    if (tech && !relevance.trim()) {
      next.relevance = "Say how the technology is relevant";
    }
    if (result?.kind === "stop" && !justification.trim()) {
      next.justification = "A justification is required";
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await persist();
      const sent = await submitProposal(
        saved.id,
        result?.kind === "stop" ? justification.trim() : undefined,
      );
      setSubmitted(sent);
    } catch (e) {
      setError(detailOf(e));
      setBusy(false);
    }
  }

  if (submitted) {
    return (
      <div className={styles.card}>
        <StatusBanner variant="success" message="Proposal submitted" />
        <p>
          A curator checks your proposal. When it is accepted, the project is
          created and you become its owner. You can follow the status, and
          withdraw the proposal while it waits, under My proposals.
        </p>
        <div>
          <Link to={funnelViewPath("proposals")}>My proposals</Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <StatusBanner variant="error" message={error} />
      <StatusBanner variant="success" message={info} />
      {methods.length > 1 && (
        <ProcessPicker
          methods={methods}
          processInfo={processInfo}
          value={methodKey}
          error={errors.method}
          onChange={changeMethod}
        />
      )}
      {method && <WhatHappensNext info={processInfo[method.key]} />}

      {questions.length > 0 && (
        <section className={styles.card} aria-label="Is this an innovation?">
          <h2 className={styles.cardTitle}>Is this an innovation?</h2>
          <p className={styles.help}>
            Answer a few questions. The result is advice: you can always
            continue.
          </p>
          <TriageForm
            questions={questions}
            answers={answers}
            onAnswer={(key, value) =>
              setAnswers((prev) => ({ ...prev, [key]: value }))
            }
            result={result}
            checking={checking}
            justification={justification}
            onJustification={setJustification}
            justificationError={errors.justification}
          />
        </section>
      )}

      <section className={styles.card} aria-label="About the project">
        <h2 className={styles.cardTitle}>About the project</h2>
        <Input
          label="Title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          error={errors.title}
          required
        />
        <Input
          label="One-line summary"
          value={summary}
          maxLength={2000}
          onChange={(e) => setSummary(e.target.value)}
          error={errors.summary}
          required
        />
        <SimilarItems title={title} summary={summary} />
        {method && method.tracks.length > 0 && (
          <Select
            label="Track"
            value={trackKey}
            onChange={(e) => {
              setTrackKey(e.target.value);
              setTrackTouched(true);
            }}
            options={[
              { value: "", label: "No track yet" },
              ...method.tracks.map((t) => ({ value: t.key, label: t.label })),
            ]}
          />
        )}
        <Input
          label="Division"
          value={division}
          maxLength={120}
          onChange={(e) => setDivision(e.target.value)}
        />
        <div className={styles.suggestionsAnchor}>
          <Input
            label="Business owner"
            value={ownerText}
            autoComplete="off"
            placeholder="Search a person or type a name"
            onChange={(e) => {
              setOwnerText(e.target.value);
              setOwnerPersonId(null);
            }}
          />
          {options.length > 0 && (
            <ul
              aria-label="Matching people"
              className={`nd-listbox ${styles.suggestions}`}
            >
              {options.map((person) => (
                <li key={person.person_id}>
                  <button
                    type="button"
                    className={`nd-listbox__option ${styles.suggestion}`}
                    onClick={() => {
                      setOwnerPersonId(person.person_id);
                      setOwnerText(person.name);
                      setOptions([]);
                    }}
                  >
                    {person.name}{" "}
                    {person.department && (
                      <span className={styles.suggestionDetail}>
                        {person.department}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {tech && (
          <>
            <p className={styles.plain}>
              Technology: <strong>{tech.name}</strong>
            </p>
            <Input
              label="How is this technology relevant?"
              value={relevance}
              maxLength={500}
              onChange={(e) => setRelevance(e.target.value)}
              error={errors.relevance}
              required
            />
          </>
        )}
      </section>

      <div className={styles.actions}>
        <Button variant="secondary" onClick={saveDraft} disabled={busy}>
          Save draft
        </Button>
        <Button onClick={submit} disabled={busy}>
          Submit proposal
        </Button>
      </div>
    </>
  );
}

function ProposalState({
  proposal,
  questionTexts,
  trackLabels,
}: {
  proposal: Proposal;
  questionTexts: Record<string, string>;
  trackLabels: Record<string, string>;
}) {
  const navigate = useNavigate();
  const [current, setCurrent] = useState(proposal);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(
    action: () => Promise<Proposal>,
    then?: (p: Proposal) => void,
  ) {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      if (then) then(next);
      else setCurrent(next);
    } catch (e) {
      setError(detailOf(e));
    } finally {
      setBusy(false);
    }
  }

  const p = current;
  return (
    <>
      <StatusBanner variant="error" message={error} />
      <ProposalCard
        proposal={p}
        questionTexts={questionTexts}
        trackLabels={trackLabels}
        linkTitle={false}
      />
      <div className={styles.actions}>
        {p.status === "declined" && p.next_id && (
          <Link to={proposalPath(p.next_id)}>View the resubmission</Link>
        )}
        {p.permissions.can_withdraw && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => run(() => withdrawProposal(p.id))}
          >
            Withdraw
          </Button>
        )}
        {p.permissions.can_resubmit && (
          <Button
            disabled={busy}
            onClick={() =>
              run(
                () => resubmitProposal(p.id, { draft: true }),
                (draft) => navigate(proposalPath(draft.id)),
              )
            }
          >
            Revise and resubmit
          </Button>
        )}
      </div>
    </>
  );
}

type Loaded = {
  methods: IntakeMethod[];
  processInfo: Record<string, ProcessInfo>;
  proposal: Proposal | null;
};

async function loadProcessInfo(
  methods: IntakeMethod[],
): Promise<Record<string, ProcessInfo>> {
  const entries = await Promise.all(
    methods.map(async (m): Promise<[string, ProcessInfo] | null> => {
      try {
        const version = await getPublishedVersion(m.key);
        const definition = version.definition;
        return [
          m.key,
          {
            description: definition.meta.description ?? "",
            phases: definition.phases.map((p) => ({
              key: p.key,
              label: p.label,
            })),
          },
        ];
      } catch {
        return null;
      }
    }),
  );
  return Object.fromEntries(
    entries.filter((e): e is [string, ProcessInfo] => e !== null),
  );
}

/**
 * Propose a project (`/projects/propose`) or show one proposal
 * (`/projects/proposals/:id`): an editable draft or a read-only status view.
 */
export function ProposePage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const [data, setData] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<"not_found" | "error" | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setFailure(null);
    Promise.all([getIntake(), id ? getProposal(id) : Promise.resolve(null)])
      .then(async ([intake, proposal]) => {
        const processInfo = await loadProcessInfo(intake.methods);
        if (!cancelled) {
          setData({ methods: intake.methods, processInfo, proposal });
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setFailure(
          e instanceof ApiError && (e.status === 404 || e.status === 403)
            ? "not_found"
            : "error",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const technologyId = searchParams.get("technology");
  const technology: TechnologyRef | null =
    !id && technologyId
      ? {
          id: technologyId,
          name: searchParams.get("name") || "The linked technology",
        }
      : null;
  const notice = (location.state as { notice?: string } | null)?.notice ?? null;

  let body;
  if (failure === "not_found") {
    body = (
      <EmptyState>
        This proposal does not exist or is not visible to you.
      </EmptyState>
    );
  } else if (failure === "error") {
    body = <EmptyState>The proposal could not be loaded.</EmptyState>;
  } else if (!data) {
    body = <LoadingState block />;
  } else if (
    data.proposal &&
    !(data.proposal.status === "draft" && data.proposal.permissions.can_edit)
  ) {
    body = (
      <ProposalState
        proposal={data.proposal}
        questionTexts={Object.fromEntries(
          data.methods.flatMap((m) =>
            (m.intake?.questions ?? []).map((q) => [q.key, q.text]),
          ),
        )}
        trackLabels={Object.fromEntries(
          data.methods.flatMap((m) => m.tracks.map((t) => [t.key, t.label])),
        )}
      />
    );
  } else {
    body = (
      <ProposeForm
        key={data.proposal?.id ?? "new"}
        methods={data.methods}
        processInfo={data.processInfo}
        proposal={data.proposal}
        technology={technology}
        notice={notice}
      />
    );
  }

  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <Link to={projectsPath()}>Projects</Link>
        <span aria-hidden="true">›</span>
        {id && (
          <>
            <Link to={funnelViewPath("proposals")}>Proposals</Link>
            <span aria-hidden="true">›</span>
          </>
        )}
        <span>{id ? "Proposal" : "New proposal"}</span>
      </nav>
      <h1 className={styles.title}>{id ? "Proposal" : "Propose a project"}</h1>
      {body}
    </div>
  );
}

export default ProposePage;

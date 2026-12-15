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
import { getTechnologyEvidence } from "../api/funnelRadar";
import {
  createProposal,
  deleteProposal,
  getIntake,
  getProposal,
  patchProposal,
  resubmitProposal,
  submitProposal,
  triageProposal,
  withdrawProposal,
} from "../api/proposals";
import { Button } from "../shared/Button";
import { useConfirm } from "../shared/ConfirmDialog";
import { EmptyState } from "../shared/EmptyState";
import { Input } from "../shared/Input";
import { LoadingState } from "../shared/LoadingState";
import { getPublishedVersion } from "../api/methods";
import { Select } from "../shared/Select";
import { StatusBanner } from "../shared/StatusBanner";
import { NoProcessNotice } from "./NoProcessNotice";
import { ProposalCard } from "./ProposalCard";
import { SimilarItems } from "./SimilarItems";
import {
  startLabel,
  type IntakeAnswers,
  type IntakeMethod,
  type ProcessInfo,
  type Proposal,
  type ProposalBody,
  type ProposalEditBody,
  type TriageResult,
} from "./proposalTypes";
import type { PersonOption } from "./projectTypes";
import { TriageForm } from "./TriageForm";
import styles from "./Proposals.module.css";
import {
  funnelViewPath,
  projectPath,
  projectsPath,
  proposalPath,
} from "./paths";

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
  onSaved?: (proposal: Proposal) => void;
  onCancel?: () => void;
};

const NEXT_STEPS = [
  "You describe the idea.",
  "A curator checks that it fits.",
  "If it fits, it becomes a project in the first phase and you become its project lead.",
];

const DIRECT_NEXT_STEPS = [
  "You answer the questions and describe the idea.",
  "The project starts at once in the first phase, and you become its project lead.",
];

/**
 * Ask for confirmation, delete the proposal and go back to its list (My work
 * for a draft, Proposals otherwise).
 *
 * Returns
 * -------
 * A function that resolves to false when the person cancels; errors of the
 * delete call are thrown to the caller.
 */
function useDeleteProposal(): (proposal: Proposal) => Promise<boolean> {
  const confirm = useConfirm();
  const navigate = useNavigate();
  return async (proposal) => {
    const ok = await confirm({
      title: proposal.status === "draft" ? "Delete draft?" : "Delete proposal?",
      body: `"${proposal.title}" is removed for good. This cannot be undone.`,
      danger: true,
    });
    if (!ok) return false;
    await deleteProposal(proposal.id);
    navigate(
      funnelViewPath(proposal.status === "draft" ? "my-work" : "proposals"),
      {
        state: { notice: `Deleted "${proposal.title}".` },
      },
    );
    return true;
  };
}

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

function WhatHappensNext({
  info,
  direct,
}: {
  info: ProcessInfo | undefined;
  direct: boolean;
}) {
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
        {(direct ? DIRECT_NEXT_STEPS : NEXT_STEPS).map((text) => (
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
  onSaved,
  onCancel,
}: FormProps) {
  const navigate = useNavigate();
  const deleteWithConfirm = useDeleteProposal();
  const editingSubmitted = proposal?.status === "submitted";
  const [methodKey, setMethodKey] = useState(() => {
    if (proposal) return proposal.method_key;
    return methods.length === 1 ? methods[0]!.key : "";
  });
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
  const [started, setStarted] = useState<string[] | null>(null);
  const [savedId, setSavedId] = useState<string | null>(proposal?.id ?? null);
  const searchSeq = useRef(0);
  const triageSeq = useRef(0);

  const method = methods.find((m) => m.key === methodKey) ?? null;
  const ownMethodGone = proposal !== null && method === null;
  const direct = !editingSubmitted && method?.mode === "direct";
  const blockedByStop = direct && result?.kind === "stop";
  const mayStart = method?.can_start ?? true;
  const questions = method?.intake?.questions ?? [];
  const unanswered = direct
    ? questions.filter((q) => typeof answers[q.key] !== "boolean").length
    : 0;
  const showPicker =
    methods.length > 1 || (ownMethodGone && methods.length > 0);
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

  const divisionField = method?.division_field ?? null;
  const savedDivision = proposal?.division ?? "";
  const keepsSaved =
    divisionField !== null &&
    savedDivision !== "" &&
    !divisionField.options.some((o) => o.label === savedDivision);
  const divisionChoice =
    divisionField?.options.find((o) => o.label === division)?.label ??
    (keepsSaved && division === savedDivision ? division : "");
  const divisionValue = divisionField
    ? divisionChoice || null
    : division.trim() || null;

  function buildBody(): ProposalBody {
    const body: ProposalBody = {
      title: title.trim(),
      summary: summary.trim(),
      division: divisionValue,
      business_owner_person_id: ownerPersonId,
      business_owner_name: ownerPersonId ? null : ownerText.trim() || null,
      suggested_track_key: trackKey || null,
      intake_answers: answers,
    };
    if (methodKey && methodKey !== proposal?.method_key) {
      body.method_key = methodKey;
    }
    if (tech) {
      body.technology_id = tech.id;
      body.relevance = relevance.trim();
    }
    return body;
  }

  async function persist(): Promise<Proposal> {
    const body = buildBody();
    const saved = savedId
      ? await patchProposal(savedId, body)
      : await createProposal(body);
    setSavedId(saved.id);
    return saved;
  }

  function check(complete: boolean): boolean {
    const next: Errors = {};
    if (!methodKey) next.method = "Choose a process";
    else if (!method)
      next.method = "This process is no longer published; choose another";
    if (!title.trim()) next.title = "Title is required";
    if (complete) {
      if (!summary.trim()) next.summary = "Summary is required";
      if (tech && !relevance.trim()) {
        next.relevance = "Say how the technology is relevant";
      }
      if (!direct && result?.kind === "stop" && !justification.trim()) {
        next.justification = "A justification is required";
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function saveDraft() {
    if (!check(false)) return;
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
    if (!check(true) || blockedByStop || unanswered > 0) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await persist();
      const sent = await submitProposal(
        saved.id,
        !direct && result?.kind === "stop" ? justification.trim() : undefined,
      );
      if (sent.status !== "accepted") {
        setSubmitted(sent);
        return;
      }
      const projects = [
        sent.project_identifier,
        sent.second_project_identifier,
      ].filter((id): id is string => Boolean(id));
      if (projects.length === 1) {
        navigate(projectPath(projects[0]!));
      } else {
        setStarted(projects);
      }
    } catch (e) {
      setError(detailOf(e));
      setBusy(false);
    }
  }

  async function saveChanges() {
    if (!proposal || !check(true)) return;
    setBusy(true);
    setError(null);
    const body: ProposalEditBody = buildBody();
    if (result?.kind === "stop") body.justification = justification.trim();
    try {
      const saved = await patchProposal(proposal.id, body);
      onSaved?.(saved);
    } catch (e) {
      setError(detailOf(e));
      setBusy(false);
    }
  }

  async function remove() {
    if (!proposal) return;
    setError(null);
    try {
      await deleteWithConfirm(proposal);
    } catch (e) {
      setError(detailOf(e));
    }
  }

  if (submitted) {
    const handedOver =
      direct && submitted.computed_result?.kind === "method"
        ? (submitted.computed_result.method_name ??
          submitted.computed_result.method_key)
        : null;
    return (
      <div className={styles.card}>
        <StatusBanner variant="success" message="Proposal submitted" />
        {handedOver && (
          <p>
            Your answers point to {handedOver}, where a curator checks each
            proposal before a project starts.
          </p>
        )}
        <p>
          A curator checks your proposal. When it is accepted, the project is
          created and you become its project lead. You can follow the status,
          and change or withdraw the proposal while it waits, under My
          proposals.
        </p>
        <div>
          <Link to={funnelViewPath("proposals")}>My proposals</Link>
        </div>
      </div>
    );
  }

  if (started) {
    return (
      <div className={styles.card}>
        <StatusBanner variant="success" message="Projects started" />
        <p>
          Your idea runs as two linked projects, and you are the project lead of
          both.
        </p>
        <ul aria-label="Started projects">
          {started.map((id) => (
            <li key={id}>
              <Link to={projectPath(id)}>{id}</Link>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const bannerError =
    error ?? (!showPicker && errors.method ? errors.method : null);

  return (
    <>
      <StatusBanner variant="error" message={bannerError} />
      <StatusBanner variant="success" message={info} />
      {editingSubmitted && (
        <p className={styles.plain}>
          You are changing a submitted proposal. It keeps its place in the
          queue, and the curator sees that it was edited.
        </p>
      )}
      {showPicker && (
        <ProcessPicker
          methods={methods}
          processInfo={processInfo}
          value={methodKey}
          error={errors.method}
          onChange={changeMethod}
        />
      )}
      {method && !editingSubmitted && (
        <WhatHappensNext info={processInfo[method.key]} direct={direct} />
      )}
      {ownMethodGone && (
        <StatusBanner
          variant="warning"
          message={`${proposal?.method_name ?? "Its process"} is no longer published. Choose another process to continue.`}
        />
      )}
      {method && !mayStart && (
        <StatusBanner
          variant="warning"
          message={`Only writers and admins can start a project in ${method.name}.`}
        />
      )}

      {questions.length > 0 && (
        <section className={styles.card} aria-label="Is this an innovation?">
          <h2 className={styles.cardTitle}>Is this an innovation?</h2>
          <p className={styles.help}>
            {direct
              ? "Answer a few questions. The result decides whether a project starts, and on which track."
              : "Answer a few questions. The result is advice: you can always continue."}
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
            stopBlocks={direct}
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
        {divisionField ? (
          <Select
            label={divisionField.label}
            value={divisionChoice}
            onChange={(e) => setDivision(e.target.value)}
            options={[
              { value: "", label: "Not chosen yet" },
              ...divisionField.options.map((o) => ({
                value: o.label,
                label: o.label,
              })),
              ...(keepsSaved
                ? [{ value: savedDivision, label: savedDivision }]
                : []),
            ]}
          />
        ) : (
          <Input
            label="Division"
            value={division}
            maxLength={120}
            onChange={(e) => setDivision(e.target.value)}
          />
        )}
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

      {editingSubmitted ? (
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={saveChanges} disabled={busy}>
            Save changes
          </Button>
        </div>
      ) : (
        <div className={styles.actions}>
          {proposal?.permissions.can_delete && (
            <Button variant="ghost" onClick={remove} disabled={busy}>
              Delete
            </Button>
          )}
          <Button variant="secondary" onClick={saveDraft} disabled={busy}>
            Save draft
          </Button>
          <Button
            onClick={submit}
            disabled={busy || blockedByStop || !mayStart || unanswered > 0}
            aria-describedby={unanswered > 0 ? "start-blocked" : undefined}
          >
            {direct ? "Start project" : "Submit proposal"}
          </Button>
        </div>
      )}
      {!editingSubmitted && unanswered > 0 && (
        <p id="start-blocked" className={styles.help}>
          {unanswered === 1
            ? "Answer the last intake question to start the project."
            : `Answer all intake questions to start the project (${unanswered} still open).`}{" "}
          You can save a draft in the meantime.
        </p>
      )}
    </>
  );
}

function ProposalState({
  proposal,
  questionTexts,
  trackLabels,
  notice,
  onChange,
  onEdit,
}: {
  proposal: Proposal;
  questionTexts: Record<string, string>;
  trackLabels: Record<string, string>;
  notice: string | null;
  onChange: (proposal: Proposal) => void;
  onEdit: () => void;
}) {
  const navigate = useNavigate();
  const deleteWithConfirm = useDeleteProposal();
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
      else onChange(next);
    } catch (e) {
      setError(detailOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setError(null);
    try {
      await deleteWithConfirm(proposal);
    } catch (e) {
      setError(detailOf(e));
    }
  }

  const p = proposal;
  return (
    <>
      <StatusBanner variant="error" message={error} />
      <StatusBanner variant="success" message={notice} />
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
        {p.permissions.can_delete && (
          <Button variant="ghost" disabled={busy} onClick={remove}>
            Delete
          </Button>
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
        {p.status === "submitted" && p.permissions.can_edit && (
          <Button variant="secondary" disabled={busy} onClick={onEdit}>
            Edit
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

function ProposalDetail({
  proposal,
  methods,
  processInfo,
}: {
  proposal: Proposal;
  methods: IntakeMethod[];
  processInfo: Record<string, ProcessInfo>;
}) {
  const [current, setCurrent] = useState(proposal);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (editing) {
    return (
      <ProposeForm
        methods={offeredMethods(methods, current)}
        processInfo={processInfo}
        proposal={current}
        technology={null}
        notice={null}
        onSaved={(saved) => {
          setCurrent(saved);
          setEditing(false);
          setNotice("Changes saved");
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <ProposalState
      proposal={current}
      notice={notice}
      questionTexts={Object.fromEntries(
        methods.flatMap((m) =>
          (m.intake?.questions ?? []).map((q) => [q.key, q.text]),
        ),
      )}
      trackLabels={Object.fromEntries(
        methods.flatMap((m) => m.tracks.map((t) => [t.key, t.label])),
      )}
      onChange={(next) => {
        setCurrent(next);
        setNotice(null);
      }}
      onEdit={() => {
        setNotice(null);
        setEditing(true);
      }}
    />
  );
}

/** Methods offered in the form: those the caller may start, and the proposal's own. */
function offeredMethods(
  methods: IntakeMethod[],
  proposal: Proposal | null,
): IntakeMethod[] {
  return methods.filter((m) => m.can_start || m.key === proposal?.method_key);
}

function NothingToStart() {
  return (
    <div role="status" className="nd-empty">
      <p>
        <strong>You cannot start a project here</strong>
      </p>
      <p>
        In the published processes only writers and admins start projects. Ask
        one of them to add your idea.
      </p>
    </div>
  );
}

type Loaded = {
  methods: IntakeMethod[];
  processInfo: Record<string, ProcessInfo>;
  proposal: Proposal | null;
  technology: TechnologyRef | "missing" | null;
};

async function loadLinkedTechnology(
  technologyId: string,
): Promise<TechnologyRef | "missing"> {
  try {
    const evidence = await getTechnologyEvidence(technologyId);
    return { id: evidence.technology_id, name: evidence.name };
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422)) {
      return "missing";
    }
    throw e;
  }
}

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
 * Propose or start a project (`/projects/propose`) or show one proposal
 * (`/projects/proposals/:id`): an editable draft, or a status view from which
 * the proposer can edit a submitted proposal.
 */
export function ProposePage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const [data, setData] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<"not_found" | "error" | null>(null);

  const technologyId = id ? null : searchParams.get("technology");

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setFailure(null);
    Promise.all([
      getIntake(),
      id ? getProposal(id) : Promise.resolve(null),
      technologyId ? loadLinkedTechnology(technologyId) : Promise.resolve(null),
    ])
      .then(async ([intake, proposal, technology]) => {
        const processInfo = await loadProcessInfo(intake.methods);
        if (!cancelled) {
          setData({
            methods: intake.methods,
            processInfo,
            proposal,
            technology,
          });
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
  }, [id, technologyId]);

  const notice = (location.state as { notice?: string } | null)?.notice ?? null;
  const proposal = data?.proposal ?? null;
  const isDraftForm = Boolean(
    proposal && proposal.status === "draft" && proposal.permissions.can_edit,
  );
  const offered = data ? offeredMethods(data.methods, proposal) : [];

  let body;
  if (failure === "not_found") {
    body = (
      <EmptyState>
        This proposal does not exist or is not visible to you.
      </EmptyState>
    );
  } else if (failure === "error") {
    body = (
      <EmptyState>
        {id
          ? "The proposal could not be loaded."
          : "The processes could not be loaded."}
      </EmptyState>
    );
  } else if (!data) {
    body = <LoadingState block />;
  } else if (data.technology === "missing") {
    body = (
      <EmptyState>The technology in this link could not be found.</EmptyState>
    );
  } else if (proposal && !isDraftForm) {
    body = (
      <ProposalDetail
        key={proposal.id}
        proposal={proposal}
        methods={data.methods}
        processInfo={data.processInfo}
      />
    );
  } else if (data.methods.length === 0) {
    body = <NoProcessNotice />;
  } else if (offered.length === 0) {
    body = <NothingToStart />;
  } else {
    body = (
      <ProposeForm
        key={proposal?.id ?? "new"}
        methods={offered}
        processInfo={data.processInfo}
        proposal={proposal}
        technology={data.technology}
        notice={notice}
      />
    );
  }

  const label = startLabel(data?.methods ?? null) ?? "Propose a project";
  const draftMethod = isDraftForm
    ? data?.methods.find((m) => m.key === proposal?.method_key)
    : undefined;
  const heading = id
    ? draftMethod?.mode === "direct"
      ? "Start a project"
      : "Proposal"
    : label;

  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <Link to={projectsPath()}>Projects</Link>
        <span aria-hidden="true">›</span>
        {id && (
          <>
            {isDraftForm ? (
              <Link to={funnelViewPath("my-work")}>My work</Link>
            ) : (
              <Link to={funnelViewPath("proposals")}>Proposals</Link>
            )}
            <span aria-hidden="true">›</span>
          </>
        )}
        <span>
          {id
            ? isDraftForm
              ? "Draft"
              : "Proposal"
            : label === "Start a project"
              ? "New project"
              : "New proposal"}
        </span>
      </nav>
      <h1 className={styles.title}>{heading}</h1>
      {body}
    </div>
  );
}

export default ProposePage;

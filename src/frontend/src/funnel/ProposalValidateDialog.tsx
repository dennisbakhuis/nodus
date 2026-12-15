import { useState } from "react";
import { acceptProposal, declineProposal } from "../api/proposals";
import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { Select } from "../shared/Select";
import { StatusBanner } from "../shared/StatusBanner";
import { Textarea } from "../shared/Textarea";
import type {
  AcceptBody,
  FinalResultKind,
  IntakeMethod,
  Proposal,
} from "./proposalTypes";
import styles from "./Proposals.module.css";

type Props = {
  proposal: Proposal | null;
  mode: "accept" | "decline";
  methods: IntakeMethod[];
  onClose: () => void;
  onDone: (proposal: Proposal) => void;
};

type Choice = {
  kind: FinalResultKind | "";
  methodKey: string;
  trackKey: string;
  tracks: [string, string];
};

const KIND_OPTIONS = [
  { value: "proceed", label: "One project" },
  { value: "track", label: "One project on a track" },
  { value: "paired", label: "Two linked projects" },
];

function detailOf(error: unknown): string {
  const detail = (error as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  return error instanceof Error ? error.message : "Could not save";
}

/** The final result the backend derives when nothing is overridden. */
export function defaultChoice(proposal: Proposal): Choice {
  const result = proposal.computed_result;
  const methodKey = result?.method_key || proposal.method_key;
  const empty: Choice = {
    kind: "",
    methodKey,
    trackKey: "",
    tracks: ["", ""],
  };
  if (!result) return { ...empty, kind: "proceed" };
  switch (result.kind) {
    case "track":
      return { ...empty, kind: "track", trackKey: result.track_key ?? "" };
    case "paired":
      return {
        ...empty,
        kind: "paired",
        tracks: [result.tracks[0]?.key ?? "", result.tracks[1]?.key ?? ""],
      };
    case "method":
      return { ...empty, kind: "proceed" };
    case "proceed":
      return {
        ...empty,
        kind: "proceed",
        trackKey: proposal.suggested_track_key ?? "",
      };
    case "none":
      return proposal.suggested_track_key
        ? { ...empty, kind: "track", trackKey: proposal.suggested_track_key }
        : { ...empty, kind: "proceed" };
    case "stop":
      return empty;
  }
}

function sameChoice(a: Choice, b: Choice): boolean {
  return (
    a.kind === b.kind &&
    a.methodKey === b.methodKey &&
    (a.kind === "paired"
      ? a.tracks[0] === b.tracks[0] && a.tracks[1] === b.tracks[1]
      : a.trackKey === b.trackKey)
  );
}

function AcceptForm({
  proposal,
  methods,
  onClose,
  onDone,
}: Omit<Props, "mode" | "proposal"> & { proposal: Proposal }) {
  const initial = defaultChoice(proposal);
  const stopped = proposal.computed_result?.kind === "stop";
  const [choice, setChoice] = useState<Choice>(initial);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const method = methods.find((m) => m.key === choice.methodKey);
  const trackOptions = (method?.tracks ?? []).map((t) => ({
    value: t.key,
    label: t.label,
  }));
  const changed = !sameChoice(choice, initial);
  const needsReason = stopped || changed;
  const pairedIncomplete =
    choice.kind === "paired" &&
    (!choice.tracks[0] ||
      !choice.tracks[1] ||
      choice.tracks[0] === choice.tracks[1]);

  async function submit() {
    if (!choice.kind) {
      setError("Choose what the proposal becomes");
      return;
    }
    if (pairedIncomplete) {
      setError("Choose two different tracks");
      return;
    }
    if (choice.kind === "track" && !choice.trackKey) {
      setError("Choose a track");
      return;
    }
    if (needsReason && !reason.trim()) {
      setError("Give a reason for changing the result");
      return;
    }
    const body: AcceptBody = {
      kind: choice.kind,
      method_key: choice.methodKey,
      track_key: choice.kind === "paired" ? null : choice.trackKey || null,
      ...(choice.kind === "paired" ? { tracks: [...choice.tracks] } : {}),
      ...(needsReason ? { override_reason: reason.trim() } : {}),
      seen_updated_at: proposal.updated_at,
    };
    setBusy(true);
    setError(null);
    try {
      onDone(await acceptProposal(proposal.id, body));
    } catch (e) {
      setError(detailOf(e));
      setBusy(false);
    }
  }

  return (
    <div className={styles.stack} style={{ minWidth: "min(380px, 100%)" }}>
      <StatusBanner variant="error" message={error} />
      <p className={styles.help}>
        Accepting creates the project. {proposal.proposer.name} becomes its
        project lead.
      </p>
      {stopped && (
        <StatusBanner
          variant="warning"
          message="The questions pointed to a regular improvement. Accepting needs a reason."
        />
      )}
      <Select
        label="Result"
        value={choice.kind}
        onChange={(e) =>
          setChoice({ ...choice, kind: e.target.value as FinalResultKind })
        }
        options={[
          ...(choice.kind === "" ? [{ value: "", label: "Choose…" }] : []),
          ...KIND_OPTIONS,
        ]}
      />
      {methods.length > 1 && (
        <Select
          label="Process"
          value={choice.methodKey}
          onChange={(e) =>
            setChoice({
              ...choice,
              methodKey: e.target.value,
              trackKey: "",
              tracks: ["", ""],
            })
          }
          options={methods.map((m) => ({ value: m.key, label: m.name }))}
        />
      )}
      {(choice.kind === "track" || choice.kind === "proceed") &&
        trackOptions.length > 0 && (
          <Select
            label="Track"
            value={choice.trackKey}
            onChange={(e) => setChoice({ ...choice, trackKey: e.target.value })}
            options={[{ value: "", label: "No track yet" }, ...trackOptions]}
          />
        )}
      {choice.kind === "paired" &&
        [0, 1].map((index) => (
          <Select
            key={index}
            label={`Track ${index + 1}`}
            value={choice.tracks[index] ?? ""}
            onChange={(e) => {
              const next: [string, string] = [...choice.tracks];
              next[index] = e.target.value;
              setChoice({ ...choice, tracks: next });
            }}
            options={[{ value: "", label: "Choose a track" }, ...trackOptions]}
          />
        ))}
      {needsReason && (
        <Textarea
          label="Override reason"
          value={reason}
          rows={3}
          maxLength={2000}
          onChange={(e) => setReason(e.target.value)}
          required
        />
      )}
      <div className="nd-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={busy}>
          {busy ? "Accepting…" : "Accept proposal"}
        </Button>
      </div>
    </div>
  );
}

function DeclineForm({
  proposal,
  onClose,
  onDone,
}: Omit<Props, "mode" | "proposal" | "methods"> & { proposal: Proposal }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!reason.trim()) {
      setError("A reason is required");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await declineProposal(proposal.id, reason.trim()));
    } catch (e) {
      setError(detailOf(e));
      setBusy(false);
    }
  }

  return (
    <div className={styles.stack} style={{ minWidth: "min(380px, 100%)" }}>
      <StatusBanner variant="error" message={error} />
      <p className={styles.help}>
        {proposal.proposer.name} sees the reason and can revise and resubmit.
      </p>
      <Textarea
        label="Reason"
        value={reason}
        rows={4}
        maxLength={2000}
        onChange={(e) => setReason(e.target.value)}
        required
      />
      <div className="nd-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" onClick={submit} disabled={busy}>
          {busy ? "Declining…" : "Decline proposal"}
        </Button>
      </div>
    </div>
  );
}

/** Dialog in which a writer or admin accepts or declines a submitted proposal. */
export function ProposalValidateDialog({
  proposal,
  mode,
  methods,
  onClose,
  onDone,
}: Props) {
  return (
    <Modal
      open={proposal !== null}
      onClose={onClose}
      title={mode === "accept" ? "Accept proposal" : "Decline proposal"}
    >
      {proposal &&
        (mode === "accept" ? (
          <AcceptForm
            proposal={proposal}
            methods={methods}
            onClose={onClose}
            onDone={onDone}
          />
        ) : (
          <DeclineForm proposal={proposal} onClose={onClose} onDone={onDone} />
        ))}
    </Modal>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { convertInitiative } from "../api/funnelRadar";
import { getPublishedVersion, listMethods } from "../api/methods";
import { Button } from "../shared/Button";
import { Modal } from "../shared/Modal";
import { Select } from "../shared/Select";
import { StatusBanner } from "../shared/StatusBanner";
import type { MethodTrack } from "./methodTypes";
import { NoProcessNotice } from "./NoProcessNotice";
import styles from "./RadarLinks.module.css";

const RELEVANCE_MAX = 500;

export type ConvertibleInitiative = {
  id: string;
  title: string;
  description?: string | null;
};

type Props = {
  open: boolean;
  initiative: ConvertibleInitiative | null;
  onClose: () => void;
  onConverted: (identifier: string) => void;
};

type MethodChoice = { key: string; name: string };

function errorText(error: unknown): string {
  const detail = (error as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  return error instanceof Error
    ? error.message
    : "Could not convert the initiative";
}

function ConvertForm({
  initiative,
  onClose,
  onConverted,
}: Omit<Props, "open" | "initiative"> & {
  initiative: ConvertibleInitiative;
}) {
  const [methods, setMethods] = useState<MethodChoice[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [methodKey, setMethodKey] = useState("");
  const [tracks, setTracks] = useState<MethodTrack[]>([]);
  const [trackKey, setTrackKey] = useState("");
  const [relevance, setRelevance] = useState(
    (initiative.description?.trim() || initiative.title).slice(
      0,
      RELEVANCE_MAX,
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listMethods()
      .then((rows) => {
        if (cancelled) return;
        const published = rows
          .filter((m) => m.published_version !== null)
          .map((m) => ({ key: m.key, name: m.name }));
        setMethods(published);
        if (published.length === 1) setMethodKey(published[0]!.key);
      })
      .catch(() => {
        if (cancelled) return;
        setMethods([]);
        setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setTrackKey("");
    if (!methodKey) {
      setTracks([]);
      return;
    }
    let cancelled = false;
    getPublishedVersion(methodKey)
      .then((v) => {
        if (!cancelled) setTracks(v.definition.tracks ?? []);
      })
      .catch(() => {
        if (!cancelled) setTracks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [methodKey]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!methodKey || !relevance.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await convertInitiative(initiative.id, {
        method_key: methodKey,
        ...(trackKey ? { track_key: trackKey } : {}),
        relevance: relevance.trim(),
      });
      onConverted(result.project.identifier);
    } catch (e) {
      setError(errorText(e));
      setSubmitting(false);
    }
  }

  if (methods !== null && methods.length === 0 && !loadFailed) {
    return (
      <>
        <NoProcessNotice />
        <div className="nd-dialog__actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </>
    );
  }

  return (
    <form className={styles.stack} onSubmit={submit} noValidate>
      <StatusBanner
        variant="error"
        message={
          error ?? (loadFailed ? "The processes could not be loaded" : null)
        }
      />
      <p className={styles.note}>
        A project is created from <strong>{initiative.title}</strong> and linked
        to its technology. The initiative itself stays as it is.
      </p>
      <Select
        label="Process"
        value={methodKey}
        onChange={(e) => setMethodKey(e.target.value)}
        options={[
          { value: "", label: "Choose a process" },
          ...(methods ?? []).map((m) => ({ value: m.key, label: m.name })),
        ]}
      />
      {tracks.length > 0 && (
        <Select
          label="Track"
          value={trackKey}
          onChange={(e) => setTrackKey(e.target.value)}
          options={[
            { value: "", label: "No track yet" },
            ...tracks.map((t) => ({ value: t.key, label: t.label })),
          ]}
        />
      )}
      <label className={styles.fieldLabel}>
        Why is the technology relevant to this project?
        <textarea
          className="nd-input nd-input--md"
          rows={3}
          maxLength={RELEVANCE_MAX}
          value={relevance}
          onChange={(e) => setRelevance(e.target.value)}
        />
      </label>
      <div className="nd-dialog__actions">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={submitting || !methodKey || !relevance.trim()}
        >
          {submitting ? "Creating…" : "Create project"}
        </Button>
      </div>
    </form>
  );
}

/** Dialog that turns an initiative into a project (writers and admins). */
export function ConvertInitiativeDialog({ open, initiative, ...rest }: Props) {
  return (
    <Modal open={open} onClose={rest.onClose} title="Convert to project">
      {open && initiative && <ConvertForm initiative={initiative} {...rest} />}
    </Modal>
  );
}

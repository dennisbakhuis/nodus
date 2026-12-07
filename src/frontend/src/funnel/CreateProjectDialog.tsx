import { useEffect, useRef, useState, type FormEvent } from "react";
import { getPublishedVersion } from "../api/methods";
import { createProject, searchPersonOptions } from "../api/funnel";
import { Button } from "../shared/Button";
import { Input } from "../shared/Input";
import { Modal } from "../shared/Modal";
import { Select } from "../shared/Select";
import { StatusBanner } from "../shared/StatusBanner";
import type { MethodTrack } from "./methodTypes";
import type { MethodOption } from "./FunnelSidebar";
import { SimilarItems } from "./SimilarItems";
import type { CreateProjectBody, PersonOption } from "./projectTypes";

type Props = {
  open: boolean;
  onClose: () => void;
  methods: MethodOption[];
  defaultMethod?: string;
  onCreated: (identifier: string) => void;
};

type Errors = Partial<Record<"method" | "title" | "summary", string>>;

const SEARCH_DELAY_MS = 200;

function detailOf(error: unknown): string {
  const detail = (error as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  return error instanceof Error
    ? error.message
    : "Could not create the project";
}

function CreateForm({
  methods,
  defaultMethod,
  onClose,
  onCreated,
}: Omit<Props, "open">) {
  const [methodKey, setMethodKey] = useState(
    methods.length === 1 ? methods[0]?.key : (defaultMethod ?? ""),
  );
  const [tracks, setTracks] = useState<MethodTrack[]>([]);
  const [trackKey, setTrackKey] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [division, setDivision] = useState("");
  const [ownerText, setOwnerText] = useState("");
  const [ownerPerson, setOwnerPerson] = useState<PersonOption | null>(null);
  const [options, setOptions] = useState<PersonOption[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const searchSeq = useRef(0);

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

  useEffect(() => {
    const text = ownerText.trim();
    if (ownerPerson || text.length < 2) {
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
  }, [ownerText, ownerPerson]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const next: Errors = {};
    if (!methodKey) next.method = "Choose a process";
    if (!title.trim()) next.title = "Title is required";
    if (!summary.trim()) next.summary = "Summary is required";
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const body: CreateProjectBody = {
      title: title.trim(),
      summary: summary.trim(),
      method_key: methodKey,
    };
    if (trackKey) body.track_key = trackKey;
    if (division.trim()) body.division = division.trim();
    if (ownerPerson) {
      body.business_owner_person_id = ownerPerson.person_id;
    } else if (ownerText.trim()) {
      body.business_owner_name = ownerText.trim();
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createProject(body);
      onCreated(created.identifier);
    } catch (err) {
      setSubmitError(detailOf(err));
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-3)",
        minWidth: 380,
      }}
    >
      <StatusBanner variant="error" message={submitError} />
      {methods.length > 1 && (
        <Select
          label="Process"
          value={methodKey}
          onChange={(e) => setMethodKey(e.target.value)}
          error={errors.method}
          options={[
            { value: "", label: "Choose a process" },
            ...methods.map((m) => ({ value: m.key, label: m.name })),
          ]}
        />
      )}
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
      <Input
        label="Division"
        value={division}
        maxLength={120}
        onChange={(e) => setDivision(e.target.value)}
      />
      <div style={{ position: "relative" }}>
        <Input
          label="Business owner"
          value={ownerText}
          autoComplete="off"
          placeholder="Search a person or type a name"
          onChange={(e) => {
            setOwnerText(e.target.value);
            setOwnerPerson(null);
          }}
        />
        {options.length > 0 && (
          <ul
            aria-label="Matching people"
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              margin: 0,
              padding: 0,
              listStyle: "none",
              background: "var(--color-white)",
              border: "1px solid var(--color-border-strong)",
              borderRadius: "var(--radius-md)",
              boxShadow: "var(--shadow-md)",
              zIndex: 5,
              maxHeight: 180,
              overflowY: "auto",
            }}
          >
            {options.map((person) => (
              <li key={person.person_id}>
                <button
                  type="button"
                  onClick={() => {
                    setOwnerPerson(person);
                    setOwnerText(person.name);
                    setOptions([]);
                  }}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    padding: "6px 10px",
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    fontFamily: "var(--font-family)",
                    fontSize: "var(--font-size-sm)",
                  }}
                >
                  {person.name}
                  {person.department ? ` · ${person.department}` : ""}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? "Creating…" : "Create project"}
        </Button>
      </div>
    </form>
  );
}

/** Dialog that registers a new project (writers and admins). */
export function CreateProjectDialog({ open, ...rest }: Props) {
  return (
    <Modal open={open} onClose={rest.onClose} title="Add a project">
      {open && <CreateForm {...rest} />}
    </Modal>
  );
}

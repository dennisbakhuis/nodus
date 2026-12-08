type PersonPublic = {
  id: string;
  full_name: string;
  company: string;
  department: string | null;
  role: string | null;
};

type Props = {
  person: PersonPublic;
  linkRole: string;
};

const ROLE_LABELS: Record<string, string> = {
  Author: "Author",
  Owner: "Owner",
  SubjectMatterExpert: "SME",
  Contact: "Contact",
  ProjectLead: "Project Lead",
};

export function PersonChip({ person, linkRole }: Props) {
  const roleLabel = ROLE_LABELS[linkRole] ?? linkRole;

  return (
    <div
      style={{
        display: "inline-flex",
        flexDirection: "column",
        gap: "2px",
        minWidth: 0,
        maxWidth: "100%",
      }}
      data-testid="person-chip"
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          flexWrap: "wrap",
        }}
      >
        <span
          style={{
            fontSize: "var(--font-size-sm)",
            fontWeight: "var(--font-weight-semibold)",
            color: "var(--neutral-ink)",
            lineHeight: 1.3,
          }}
          data-testid="person-chip-name"
        >
          {person.full_name}
        </span>
        <span className="nd-tag" data-testid="person-chip-role">
          {roleLabel}
        </span>
      </div>
      <div
        style={{
          fontSize: "var(--font-size-sm)",
          color: "var(--neutral-ink-muted)",
          lineHeight: 1.3,
        }}
        data-testid="person-chip-company"
      >
        {person.company}
        {person.department ? `, ${person.department}` : ""}
      </div>
    </div>
  );
}

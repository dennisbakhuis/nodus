import { Link } from "react-router-dom";

type Props = { identifiers: string[] };

/** Comma-separated links to project pages. */
export function ProjectLinks({ identifiers }: Props) {
  return (
    <>
      {identifiers.map((id, i) => (
        <span key={id}>
          {i > 0 && ", "}
          <Link to={`/funnel/${encodeURIComponent(id)}`}>{id}</Link>
        </span>
      ))}
    </>
  );
}

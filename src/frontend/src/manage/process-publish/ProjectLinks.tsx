import { Link } from "react-router-dom";
import { projectPath } from "../../funnel/paths";

type Props = { identifiers: string[] };

/** Comma-separated links to project pages. */
export function ProjectLinks({ identifiers }: Props) {
  return (
    <>
      {identifiers.map((id, i) => (
        <span key={id}>
          {i > 0 && ", "}
          <Link to={projectPath(id)}>{id}</Link>
        </span>
      ))}
    </>
  );
}

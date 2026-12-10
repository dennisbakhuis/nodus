import { Link } from "react-router-dom";
import { useAuth } from "../shared/AuthContext";

const PROCESS_PAGE = "/manage/process";

/** Shown instead of a project form while no process is published. */
export function NoProcessNotice() {
  const { isAdmin } = useAuth();
  return (
    <div role="status" className="nd-empty">
      <p>
        <strong>No process is published yet</strong>
      </p>
      <p>
        Every project runs in a process, so a project can only be started once
        one is published.{" "}
        {isAdmin
          ? "You can publish one on the Process page."
          : "Ask an administrator to publish one."}
      </p>
      {isAdmin && (
        <p>
          <Link to={PROCESS_PAGE}>Open the Process page</Link>
        </p>
      )}
    </div>
  );
}

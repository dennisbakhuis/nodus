import type { ProjectDetail } from "./projectTypes";

/**
 * How the project page presents itself to the reader: `editor` works on the
 * project, `decider` decides or reviews an open submission, `reader` only
 * looks. Presentation only; every action still checks its own permission.
 */
export type ViewerMode = "editor" | "decider" | "reader";

/** The parts of the signed-in user that matter for the viewer mode. */
export type ViewerUser = { isAdmin?: boolean } | null | undefined;

/**
 * Whether the caller can decide or review an open submission of the project.
 *
 * @param detail - The project detail with the caller's rights.
 */
export function canDecideOpen(detail: ProjectDetail): boolean {
  if (detail.next_step.waiting?.caller_role === "decider") return true;
  return detail.current_phase.checkpoints.some(
    (checkpoint) =>
      checkpoint.open_attempt !== null &&
      (checkpoint.can_decide || Boolean(checkpoint.open_attempt.can_review)),
  );
}

/**
 * Work out the viewer mode from the existing permission flags.
 *
 * Parameters
 * ----------
 * detail
 *     The project detail with the caller's permissions.
 * user
 *     The signed-in user, when known; an administrator counts as an editor.
 *
 * Returns
 * -------
 * ViewerMode
 *     `editor` for whoever can edit a project that is not archived (also
 *     when they can decide), `decider` for whoever can decide or review an
 *     open submission otherwise, `reader` for everyone else. The single
 *     rule for the whole page; the phase path uses it too.
 */
export function viewerMode(
  detail: ProjectDetail,
  user?: ViewerUser,
): ViewerMode {
  const p = detail.permissions;
  const edits = p.can_edit || p.is_admin || Boolean(user?.isAdmin);
  if (edits && !detail.archived_at) return "editor";
  if (canDecideOpen(detail)) return "decider";
  return "reader";
}

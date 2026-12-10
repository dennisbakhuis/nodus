const ROOT = "/projects";

/** Path of the projects landing page. */
export function projectsPath(): string {
  return ROOT;
}

/** Path of the projects landing page with a given `?view=` tab. */
export function funnelViewPath(view: string): string {
  return `${ROOT}?view=${encodeURIComponent(view)}`;
}

/** Path of one project page. */
export function projectPath(identifier: string): string {
  return `${ROOT}/${encodeURIComponent(identifier)}`;
}

/** Path of the self-assessment form of a checkpoint. */
export function assessPath(identifier: string, checkpointKey: string): string {
  return `${projectPath(identifier)}/assess/${encodeURIComponent(checkpointKey)}`;
}

/** Path of the review of one self-assessment attempt. */
export function reviewPath(identifier: string, attemptId: string): string {
  return `${projectPath(identifier)}/review/${encodeURIComponent(attemptId)}`;
}

/** Path of the page where a checkpoint of a project is decided. */
export function decidePath(identifier: string, checkpointKey: string): string {
  return `${projectPath(identifier)}/decide/${encodeURIComponent(checkpointKey)}`;
}

/** Path of the page for proposing a project. */
export function proposePath(): string {
  return `${ROOT}/propose`;
}

/** Path of one proposal. */
export function proposalPath(id: string): string {
  return `${ROOT}/proposals/${encodeURIComponent(id)}`;
}

/** Path of one decision meeting. */
export function sessionPath(id: string): string {
  return `${ROOT}/sessions/${encodeURIComponent(id)}`;
}

/** Path of the page that explains how the process works. */
export function methodOverviewPath(): string {
  return `${ROOT}/method`;
}

import { describe, expect, it } from "vitest";

import {
  assessPath,
  funnelViewPath,
  methodOverviewPath,
  projectPath,
  projectsPath,
  proposalPath,
  proposePath,
  reviewPath,
  sessionPath,
} from "../../src/funnel/paths";

describe("funnel paths", () => {
  it("builds the page paths under /projects", () => {
    expect(projectsPath()).toBe("/projects");
    expect(funnelViewPath("decisions")).toBe("/projects?view=decisions");
    expect(projectPath("INN-0001")).toBe("/projects/INN-0001");
    expect(assessPath("INN-0001", "pilot-check")).toBe(
      "/projects/INN-0001/assess/pilot-check",
    );
    expect(reviewPath("INN-0001", "r1")).toBe("/projects/INN-0001/review/r1");
    expect(proposePath()).toBe("/projects/propose");
    expect(proposalPath("p1")).toBe("/projects/proposals/p1");
    expect(sessionPath("s1")).toBe("/projects/sessions/s1");
    expect(methodOverviewPath()).toBe("/projects/method");
  });

  it("encodes identifiers", () => {
    expect(projectPath("a b/c")).toBe("/projects/a%20b%2Fc");
  });
});

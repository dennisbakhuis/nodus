import { describe, expect, it } from "vitest";
import { loadHelpContent } from "../../src/help/loadHelpContent";
import { routeToHelp } from "../../src/help/routeToHelp";

describe("propose help", () => {
  it("maps the proposal routes to their own page", () => {
    for (const path of ["/projects/propose", "/projects/proposals/abc-123"]) {
      expect(routeToHelp(path)).toEqual({
        slug: "projects-propose",
        title: "Propose a project",
      });
    }
    expect(routeToHelp("/projects/INN-0001").slug).toBe("projects-project");
    expect(routeToHelp("/projects").slug).toBe("projects");
  });

  it("ships the content", () => {
    expect(loadHelpContent("projects-propose")).toContain(
      "# Propose a project",
    );
    expect(loadHelpContent("projects")).toContain("Proposals");
  });
});

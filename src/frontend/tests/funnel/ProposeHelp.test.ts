import { describe, expect, it } from "vitest";
import { loadHelpContent } from "../../src/help/loadHelpContent";
import { routeToHelp } from "../../src/help/routeToHelp";

describe("propose help", () => {
  it("maps the proposal routes to their own page", () => {
    for (const path of ["/funnel/propose", "/funnel/proposals/abc-123"]) {
      expect(routeToHelp(path)).toEqual({
        slug: "funnel-propose",
        title: "Propose a project",
      });
    }
    expect(routeToHelp("/funnel/INN-0001").slug).toBe("funnel-project");
    expect(routeToHelp("/funnel").slug).toBe("funnel");
  });

  it("ships the content", () => {
    expect(loadHelpContent("funnel-propose")).toContain("# Propose a project");
    expect(loadHelpContent("funnel")).toContain("Proposals");
  });
});

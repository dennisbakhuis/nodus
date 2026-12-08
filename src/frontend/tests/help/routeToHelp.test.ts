import { describe, expect, it } from "vitest";
import { hasBundledHelp } from "../../src/help/loadHelpContent";
import {
  helpTitleForSlug,
  routeToHelp,
  routedHelpSlugs,
} from "../../src/help/routeToHelp";

describe("routeToHelp on the projects pages", () => {
  const cases: [string, string, string][] = [
    ["/projects", "", "projects"],
    ["/projects", "?view=my-work", "projects"],
    ["/projects", "?view=board", "projects-board"],
    ["/projects", "?view=overview", "projects-overview"],
    ["/projects", "?view=all", "projects-list"],
    ["/projects", "?view=table", "projects-list"],
    ["/projects", "?view=decisions", "projects-decisions"],
    ["/projects", "?view=proposals", "projects-proposals"],
    ["/projects", "?view=radar", "projects-radar-check"],
    ["/projects", "?view=unknown", "projects"],
    ["/projects", "?q=foo&view=board", "projects-board"],
    ["/projects/", "", "projects"],
    ["/projects/method", "", "projects-method"],
    ["/projects/INN-0001", "", "projects-project"],
    ["/projects/INN-0001/assess/gate-1", "", "projects-assessment"],
    ["/projects/INN-0001/review/12", "", "projects-review"],
    ["/projects/propose", "", "projects-propose"],
    ["/projects/proposals/4", "", "projects-propose"],
    ["/projects/sessions/3", "", "projects-session"],
  ];

  it.each(cases)("maps %s%s to %s", (path, search, slug) => {
    expect(routeToHelp(path, search).slug).toBe(slug);
  });

  it("still matches the old /funnel prefix", () => {
    expect(routeToHelp("/funnel").slug).toBe("projects");
    expect(routeToHelp("/funnel", "?view=board").slug).toBe("projects-board");
    expect(routeToHelp("/funnel/method").slug).toBe("projects-method");
    expect(routeToHelp("/funnel/INN-0001").slug).toBe("projects-project");
  });

  it("does not let the method page be read as a project", () => {
    expect(routeToHelp("/projects/method").title).toBe("The process");
  });
});

describe("routed slugs", () => {
  it("has a bundled page and a title for every slug", () => {
    for (const slug of routedHelpSlugs()) {
      expect(hasBundledHelp(slug), slug).toBe(true);
      expect(helpTitleForSlug(slug), slug).toBeTruthy();
    }
  });

  it("includes every projects slug", () => {
    expect(routedHelpSlugs()).toEqual(
      expect.arrayContaining([
        "projects",
        "projects-board",
        "projects-overview",
        "manage-strategic-priorities",
        "projects-list",
        "projects-decisions",
        "projects-proposals",
        "projects-radar-check",
        "projects-method",
        "projects-project",
        "projects-assessment",
        "projects-review",
        "projects-propose",
        "projects-session",
      ]),
    );
  });
});

describe("strategic priorities help", () => {
  it("maps the manage page to its own help page", () => {
    expect(routeToHelp("/manage/strategic-priorities")).toEqual({
      slug: "manage-strategic-priorities",
      title: "Strategic priorities",
    });
  });
});

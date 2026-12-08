import { describe, expect, it } from "vitest";
import { loadHelpContent } from "../../src/help/loadHelpContent";
import { routeToHelp } from "../../src/help/routeToHelp";

describe("branding help", () => {
  it("maps the manage page to its own help page", () => {
    expect(routeToHelp("/manage/branding")).toEqual({
      slug: "manage-branding",
      title: "Branding",
    });
    expect(loadHelpContent("manage-branding")).toContain("# Branding");
  });
});

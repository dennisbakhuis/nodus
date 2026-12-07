import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  filtersFromParams,
  filtersToParams,
  filtersToQuery,
  FUNNEL_VIEWS,
  hasActiveFilters,
  isProjectView,
  resetFilters,
  resolveView,
  viewBadges,
} from "../../src/funnel/funnelFilters";
import { action, myWork, project } from "./FunnelPageFixtures";

describe("funnel filters and the URL", () => {
  it("round-trips every filter", () => {
    const filters = {
      ...EMPTY_FILTERS,
      view: "all" as const,
      method: "five-phase",
      phase: ["ideation", "exploration"],
      status: ["active" as const, "on_hold" as const],
      track: "tech",
      division: "Operations",
      technology: "t-1",
      priority: ["p-1", "none"],
      q: "grid twin",
      mine: true,
      stale: true,
      archived: true,
      sort: "-last_reviewed_at" as const,
    };
    const params = filtersToParams(filters);
    expect(filtersFromParams(new URLSearchParams(params.toString()))).toEqual(
      filters,
    );
  });

  it("writes nothing for the defaults", () => {
    expect(filtersToParams(EMPTY_FILTERS).toString()).toBe("");
  });

  it("ignores malformed values", () => {
    const parsed = filtersFromParams(
      new URLSearchParams("view=kanban&status=bogus&sort=nope&mine=maybe"),
    );
    expect(parsed).toEqual(EMPTY_FILTERS);
  });

  it("builds the list query", () => {
    expect(
      filtersToQuery({ ...EMPTY_FILTERS, status: ["active"], archived: true }),
    ).toMatchObject({
      status: ["active"],
      include_archived: true,
      mine: undefined,
      sort: undefined,
    });
  });

  it("resets filters but keeps view and sort", () => {
    const reset = resetFilters({
      ...EMPTY_FILTERS,
      view: "all",
      sort: "title",
      q: "x",
      mine: true,
    });
    expect(reset).toEqual({ ...EMPTY_FILTERS, view: "all", sort: "title" });
    expect(hasActiveFilters(reset)).toBe(false);
  });
});

describe("default view", () => {
  it("opens My work when it has content", () => {
    expect(resolveView(EMPTY_FILTERS, myWork({ actions: [action()] }))).toBe(
      "my-work",
    );
  });

  it("opens the table when My work is empty or unknown", () => {
    expect(resolveView(EMPTY_FILTERS, myWork())).toBe("all");
    expect(resolveView(EMPTY_FILTERS, null)).toBe("all");
  });

  it("opens the table when filters are set", () => {
    expect(
      resolveView({ ...EMPTY_FILTERS, q: "x" }, myWork({ owned: [project()] })),
    ).toBe("all");
  });

  it("lets the URL choice win", () => {
    expect(resolveView({ ...EMPTY_FILTERS, view: "my-work" }, myWork())).toBe(
      "my-work",
    );
  });
});

describe("funnel views", () => {
  it("lists six views in order", () => {
    expect(FUNNEL_VIEWS.map((v) => v.label)).toEqual([
      "My work",
      "Funnel board",
      "Overview",
      "All projects",
      "Decisions",
      "Proposals",
    ]);
  });

  it("keeps Radar links out of the shared view list but accepts it in the URL", () => {
    expect(FUNNEL_VIEWS.map((v) => v.key)).not.toContain("radar");
    const filters = filtersFromParams(new URLSearchParams("view=radar"));
    expect(filters.view).toBe("radar");
    expect(filtersToParams(filters).get("view")).toBe("radar");
  });

  it("round-trips the new views through the URL", () => {
    for (const view of ["decisions", "proposals"] as const) {
      const params = filtersToParams({ ...EMPTY_FILTERS, view });
      expect(params.toString()).toBe(`view=${view}`);
      expect(filtersFromParams(params).view).toBe(view);
    }
  });

  it("keeps the filter block for the project views only", () => {
    expect(isProjectView("board")).toBe(true);
    expect(isProjectView("all")).toBe(true);
    expect(isProjectView("my-work")).toBe(false);
    expect(isProjectView("decisions")).toBe(false);
    expect(isProjectView("proposals")).toBe(false);
  });

  it("reads the badges from the my-work counts", () => {
    const base = myWork();
    const data = {
      ...base,
      counts: {
        ...base.counts,
        decisions_waiting: 2,
        proposals_to_validate: 4,
      },
    };
    expect(viewBadges(data)).toEqual({ decisions: 2, proposals: 4 });
    expect(viewBadges(null)).toEqual({ decisions: 0, proposals: 0 });
  });
});

describe("strategic priority and overview filters", () => {
  it("keeps the priority list and the none option in the query", () => {
    const filters = {
      ...EMPTY_FILTERS,
      priority: ["p-1", "none"],
      sort: "next_decision_date" as const,
    };
    expect(filtersToParams(filters).getAll("priority")).toEqual([
      "p-1",
      "none",
    ]);
    expect(filtersToQuery(filters)).toMatchObject({
      priority: ["p-1", "none"],
      sort: "next_decision_date",
    });
    expect(hasActiveFilters(filters)).toBe(true);
    expect(resetFilters(filters).priority).toEqual([]);
  });

  it("opens the overview from the URL and treats it as a non-list view", () => {
    const filters = filtersFromParams(new URLSearchParams("view=overview"));
    expect(filters.view).toBe("overview");
    expect(isProjectView("overview")).toBe(false);
  });
});

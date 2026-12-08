import { describe, it, expect } from "vitest";
import {
  filtersFromParams,
  filtersToParams,
} from "../../src/radar/filterParams";

describe("filterParams", () => {
  it("defaults when the URL is empty", () => {
    const f = filtersFromParams(new URLSearchParams(), false);
    expect(f.registryStatuses).toEqual(["On Radar"]);
    expect(f.visibility).toBe("all");
    expect(f.minTrl).toBeNull();
    expect(f.hasFactsheet).toBeNull();
    expect(filtersFromParams(new URLSearchParams(), true).visibility).toBe(
      "public",
    );
  });

  it("round-trips a full filter set with the existing parameter names", () => {
    const query =
      "segment=a&ring=Invest&movement=new&search=grid&sr=High&min_trl=2&max_trl=7" +
      "&status=Backlog&has_factsheet=1&has_peer_refs=0&ttm=0-2+yr&person=p1&vis=private&group=g1";
    const filters = filtersFromParams(new URLSearchParams(query), true);
    expect(filters).toMatchObject({
      segments: ["a"],
      rings: ["Invest"],
      movements: ["new"],
      search: "grid",
      strategicRelevance: ["High"],
      minTrl: 2,
      maxTrl: 7,
      registryStatuses: ["Backlog"],
      hasFactsheet: true,
      hasPeerRefs: false,
      timeToMainstream: ["0-2 yr"],
      personIds: ["p1"],
      visibility: "private",
      groupIds: ["g1"],
    });
    expect(filtersToParams(filters).toString()).toBe(query);
  });

  it("ignores unknown statuses and non-numeric TRLs, omits public visibility", () => {
    const f = filtersFromParams(
      new URLSearchParams("status=Nope&min_trl=x&vis=public"),
      true,
    );
    expect(f.registryStatuses).toEqual(["On Radar"]);
    expect(f.minTrl).toBeNull();
    expect(f.visibility).toBe("public");
    expect(filtersToParams(f).has("vis")).toBe(false);
  });
});

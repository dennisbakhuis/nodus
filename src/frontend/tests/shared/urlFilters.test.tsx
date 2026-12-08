import { renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import {
  appendStringList,
  buildParams,
  parseBoolean,
  parseEnum,
  parseEnumList,
  parseNumber,
  parseString,
  parseStringList,
  setBoolean,
  setEnum,
  setNumber,
  setString,
  useSyncSearchParams,
} from "../../src/shared/urlFilters";

const sp = (q: string) => new URLSearchParams(q);

describe("urlFilters parsing", () => {
  it("parses strings with a fallback", () => {
    expect(parseString(sp("a=b"), "a")).toBe("b");
    expect(parseString(sp(""), "a")).toBe("");
    expect(parseString(sp(""), "a", "x")).toBe("x");
  });

  it("parses repeated params", () => {
    expect(parseStringList(sp("t=1&t=2"), "t")).toEqual(["1", "2"]);
    expect(parseStringList(sp(""), "t")).toEqual([]);
  });

  it("filters enum lists", () => {
    expect(parseEnumList(sp("s=a&s=z&s=b"), "s", ["a", "b"] as const)).toEqual([
      "a",
      "b",
    ]);
  });

  it("parses tri-state booleans", () => {
    expect(parseBoolean(sp("f=1"), "f")).toBe(true);
    expect(parseBoolean(sp("f=0"), "f")).toBe(false);
    expect(parseBoolean(sp("f=yes"), "f")).toBeNull();
    expect(parseBoolean(sp(""), "f")).toBeNull();
  });

  it("parses finite numbers only", () => {
    expect(parseNumber(sp("n=3"), "n")).toBe(3);
    expect(parseNumber(sp("n=abc"), "n")).toBeNull();
    expect(parseNumber(sp("n="), "n")).toBeNull();
    expect(parseNumber(sp(""), "n")).toBeNull();
  });

  it("parses enums", () => {
    expect(parseEnum(sp("v=all"), "v", ["all", "private"] as const)).toBe(
      "all",
    );
    expect(parseEnum(sp("v=x"), "v", ["all", "private"] as const)).toBeNull();
  });
});

describe("urlFilters writing", () => {
  it("omits empty and default strings", () => {
    const p = new URLSearchParams();
    setString(p, "a", "");
    setString(p, "b", "x", "x");
    setString(p, "c", "y");
    expect(p.toString()).toBe("c=y");
  });

  it("appends lists", () => {
    const p = new URLSearchParams();
    appendStringList(p, "t", ["1", "2"]);
    appendStringList(p, "u", undefined);
    expect(p.toString()).toBe("t=1&t=2");
  });

  it("writes tri-state booleans", () => {
    const p = new URLSearchParams();
    setBoolean(p, "a", true);
    setBoolean(p, "b", false);
    setBoolean(p, "c", null);
    expect(p.toString()).toBe("a=1&b=0");
  });

  it("writes numbers including zero", () => {
    const p = new URLSearchParams();
    setNumber(p, "a", 0);
    setNumber(p, "b", null);
    expect(p.toString()).toBe("a=0");
  });

  it("omits default enums", () => {
    const p = new URLSearchParams();
    setEnum(p, "a", "x", "x");
    setEnum(p, "b", "y", "x");
    expect(p.toString()).toBe("b=y");
  });
});

describe("buildParams", () => {
  it("omits defaults, empties and nulls", () => {
    const p = buildParams(
      {
        q: "",
        mode: "groups",
        layout: "radial",
        tags: ["a", "b"],
        none: null,
        on: true,
        off: false,
        n: 0,
        same: ["x"],
      },
      { mode: "groups", same: ["x"], off: false },
    );
    expect(p.toString()).toBe("layout=radial&tags=a&tags=b&on=1&n=0");
  });
});

describe("useSyncSearchParams", () => {
  it("writes the params to the URL", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={["/x?old=1"]}>{children}</MemoryRouter>
    );
    const { result } = renderHook(
      () => {
        useSyncSearchParams(sp("a=1&a=2"));
        return useLocation();
      },
      { wrapper },
    );
    expect(result.current.search).toBe("?a=1&a=2");
  });
});

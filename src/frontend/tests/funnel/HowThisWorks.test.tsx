import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HowThisWorks } from "../../src/funnel/HowThisWorks";

describe("HowThisWorks", () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("explains five ideas, links to the overview and stays hidden once dismissed", () => {
    const { unmount } = render(
      <MemoryRouter>
        <HowThisWorks />
      </MemoryRouter>,
    );
    const strip = screen.getByRole("complementary", { name: "How this works" });
    expect(within(strip).getAllByRole("listitem")).toHaveLength(5);
    for (const term of [
      "Phase",
      "Step",
      "Checkpoint",
      "Self-assessment",
      "Decision",
    ]) {
      expect(within(strip).getByText(term)).toBeInTheDocument();
    }
    expect(
      within(strip).getByRole("link", { name: "Read how the process works" }),
    ).toHaveAttribute("href", "/projects/method");
    fireEvent.click(within(strip).getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("complementary")).toBeNull();
    unmount();
    render(
      <MemoryRouter>
        <HowThisWorks />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

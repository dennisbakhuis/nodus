import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  SidebarShell,
  FiltersHeader,
  SectionHeader,
} from "../../src/shared/SidebarShell";

describe("SidebarShell", () => {
  beforeEach(() => {
    const mem: Record<string, string> = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (k in mem ? mem[k] : null),
      setItem: (k: string, v: string) => {
        mem[k] = v;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders children and persists width under the given key", () => {
    localStorage.setItem("funnel.sidebar.width", "300");
    const { container } = render(
      <MemoryRouter>
        <SidebarShell widthStorageKey="funnel.sidebar.width">
          <p>content</p>
        </SidebarShell>
      </MemoryRouter>,
    );
    expect(screen.getByText("content")).toBeInTheDocument();
    expect((container.querySelector("aside") as HTMLElement).style.width).toBe(
      "300px",
    );
    expect(screen.getByRole("separator")).toBeInTheDocument();
    expect(localStorage.getItem("radar.sidebar.width")).toBeNull();
  });

  it("shows the collapse button only when onCollapse is given", () => {
    const onCollapse = vi.fn();
    const { rerender } = render(
      <MemoryRouter>
        <SidebarShell widthStorageKey="k">x</SidebarShell>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: "Hide sidebar" })).toBeNull();
    rerender(
      <MemoryRouter>
        <SidebarShell widthStorageKey="k" onCollapse={onCollapse}>
          x
        </SidebarShell>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(onCollapse).toHaveBeenCalled();
  });

  it("renders reset affordances", () => {
    const onReset = vi.fn();
    render(
      <>
        <FiltersHeader onReset={onReset} />
        <SectionHeader label="Ring" resetLabel="Reset ring" onReset={onReset} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset all filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset ring" }));
    expect(onReset).toHaveBeenCalledTimes(2);
  });
});

import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ExplainSwitch,
  InfoButton,
  InfoHeading,
  InfoPanel,
  InfoToggle,
  useInfo,
} from "../../src/funnel/InfoToggle";

function Pair() {
  const info = useInfo("fixed-id");
  return (
    <div>
      <label htmlFor="division">Division</label>
      <InfoButton info={info} label="Division" />
      <input id="division" aria-describedby={info.panelId} />
      <InfoPanel info={info} text="Where the work sits." />
    </div>
  );
}

describe("InfoToggle", () => {
  beforeEach(() => {
    const mem: Record<string, string> = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (k in mem ? mem[k] : null),
      setItem: (k: string, v: string) => {
        mem[k] = v;
      },
    });
  });

  it("is a button with aria-expanded and a name that says what it is about", () => {
    render(<InfoToggle label="Division" text="Where the work sits." />);
    const button = screen.getByRole("button", { name: "About Division" });
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the text in the DOM under hidden until it is opened", () => {
    render(<InfoToggle label="Division" text="Where the work sits." />);
    const text = screen.getByText("Where the work sits.", { selector: "p" });
    const panel = text.parentElement as HTMLElement;
    expect(panel).toHaveAttribute("hidden");
    expect(text).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "About Division" }));
    expect(panel).not.toHaveAttribute("hidden");
    expect(text).toBeVisible();
  });

  it("links the panel to the labelled control with aria-describedby", () => {
    render(<Pair />);
    const input = screen.getByLabelText("Division");
    expect(input).toHaveAttribute("aria-describedby", "fixed-id");
    expect(input).toHaveAccessibleDescription("Where the work sits.");
    expect(
      screen.getByRole("button", { name: "About Division" }),
    ).toHaveAttribute("aria-controls", "fixed-id");
  });

  it("renders markdown when asked to", () => {
    render(<InfoToggle label="Links" text="Use **bold** words" markdown />);
    expect(screen.getByText("bold").tagName).toBe("STRONG");
  });

  it("renders nothing without text", () => {
    render(<InfoToggle label="Empty" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("puts the button in the heading row and the text below", () => {
    render(
      <InfoHeading
        heading={<h3>Other links</h3>}
        label="Other links"
        text="Documents and tools."
      />,
    );
    const heading = screen.getByRole("heading", { name: "Other links" });
    const button = screen.getByRole("button", { name: "About Other links" });
    expect(heading.parentElement).toBe(button.parentElement);
    expect(screen.getByText("Documents and tools.")).not.toBeVisible();
  });

  it("opens every toggle when Explain this page is on, and closes them again", () => {
    render(
      <>
        <ExplainSwitch />
        <InfoToggle label="One" text="First text" />
        <InfoToggle label="Two" text="Second text" />
      </>,
    );
    expect(screen.getByText("First text")).not.toBeVisible();
    act(() => {
      fireEvent.click(
        screen.getByRole("switch", { name: "Explain this page" }),
      );
    });
    expect(screen.getByText("First text")).toBeVisible();
    expect(screen.getByText("Second text")).toBeVisible();
    expect(screen.getByRole("button", { name: "About One" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    act(() => {
      fireEvent.click(
        screen.getByRole("switch", { name: "Explain this page" }),
      );
    });
    expect(screen.getByText("First text")).not.toBeVisible();
  });
});

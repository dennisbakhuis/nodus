import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { PartyBadge } from "../../src/shared/PartyBadge";

function markTint(badge: HTMLElement): string {
  return (badge.firstElementChild as HTMLElement).style.backgroundColor;
}

describe("PartyBadge", () => {
  it("renders the party name", () => {
    render(<PartyBadge name="Peer Co" slug="peer-co" />);
    expect(screen.getByLabelText("Party: Peer Co")).toHaveTextContent("Peer Co");
  });

  it("exposes the slug as data-slug", () => {
    render(<PartyBadge name="Peer Research" slug="peer-research" />);
    expect(
      screen.getByLabelText("Party: Peer Research").getAttribute("data-slug"),
    ).toBe(
      "peer-research",
    );
  });

  it("assigns different tints to different slugs", () => {
    const { rerender } = render(<PartyBadge name="A" slug="aaa" />);
    const a = markTint(screen.getByLabelText("Party: A"));
    rerender(<PartyBadge name="B" slug="zzz" />);
    const b = markTint(screen.getByLabelText("Party: B"));
    expect(a).not.toEqual(b);
  });

  it("assigns the same tint deterministically for the same slug", () => {
    const { unmount } = render(<PartyBadge name="X" slug="peer-co" />);
    const first = markTint(screen.getByLabelText("Party: X"));
    unmount();
    render(<PartyBadge name="X" slug="peer-co" />);
    const second = markTint(screen.getByLabelText("Party: X"));
    expect(second).toEqual(first);
  });

  it("uses smaller text when size=sm", () => {
    render(<PartyBadge name="S" slug="s" size="sm" />);
    expect(screen.getByLabelText("Party: S").style.fontSize).toBe(
      "var(--font-size-xs)",
    );
  });
});

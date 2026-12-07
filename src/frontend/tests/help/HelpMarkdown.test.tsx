import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { HelpMarkdown } from "../../src/help/HelpMarkdown";

describe("HelpMarkdown", () => {
  it("never renders a remote image and shows its alt text instead", () => {
    const { container } = render(
      <HelpMarkdown source="![Tracker](https://evil.example/x.png)" />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent("Tracker");
  });

  it("renders a figure image as a figure with its caption", () => {
    const { container } = render(
      <HelpMarkdown source="![The cycle](figure:scouting-cycle)" />,
    );
    expect(container.querySelector("figure svg")).not.toBeNull();
    expect(screen.getByText("The cycle").tagName).toBe("FIGCAPTION");
    expect(container.querySelector("p figure")).toBeNull();
  });

  it("does not render raw HTML", () => {
    const { container } = render(
      <HelpMarkdown source={"<script>alert(1)</script><b>x</b>\n\ntext"} />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
  });

  it("opens external links in a new tab with rel noreferrer", () => {
    render(<HelpMarkdown source="[Site](https://example.com)" />);
    const link = screen.getByRole("link", { name: "Site" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  });

  it("allows mailto and internal links without a new tab", () => {
    render(
      <MemoryRouter>
        <HelpMarkdown source="[Mail](mailto:a@example.com) [In](/projects)" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Mail" })).not.toHaveAttribute(
      "target",
    );
    expect(screen.getByRole("link", { name: "In" })).toHaveAttribute(
      "href",
      "/projects",
    );
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html;base64,AAAA",
    "ftp://example.com",
    "//example.com",
    "relative/path",
  ])("drops the link for %s", (url) => {
    const { container } = render(<HelpMarkdown source={`[Bad](${url})`} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container).toHaveTextContent("Bad");
  });

  it("calls the handler for help links", async () => {
    const onHelpLink = vi.fn();
    render(
      <HelpMarkdown
        source="[Board](help:projects-board)"
        onHelpLink={onHelpLink}
      />,
    );
    await userEvent.click(screen.getByRole("link", { name: "Board" }));
    expect(onHelpLink).toHaveBeenCalledWith("projects-board");
  });

  it("links help links to the guide when no handler is given", () => {
    render(<HelpMarkdown source="[Board](help:projects-board)" />);
    expect(screen.getByRole("link", { name: "Board" })).toHaveAttribute(
      "href",
      "/guide",
    );
  });

  it("renders a compact variant", () => {
    render(<HelpMarkdown source="hello" variant="compact" />);
    expect(screen.getByText("hello")).toHaveStyle({
      fontSize: "var(--font-size-sm)",
    });
  });

  it("adds heading anchors on request", () => {
    const { container } = render(
      <HelpMarkdown source={"## Two words"} withAnchors />,
    );
    expect(container.querySelector("h2")).toHaveAttribute("id", "two-words");
  });
});

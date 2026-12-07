import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { MarkdownEditor } from "../../src/help/MarkdownEditor";

function Harness({ initial = "", maxLength = 100 }) {
  const [value, setValue] = useState(initial);
  return (
    <MarkdownEditor
      label="Help text"
      hint="Plain markdown"
      value={value}
      onChange={setValue}
      maxLength={maxLength}
    />
  );
}

describe("MarkdownEditor", () => {
  it("has a labelled textarea with the limit and a counter", () => {
    render(<Harness initial="abc" maxLength={50} />);
    const area = screen.getByLabelText("Help text");
    expect(area).toHaveAttribute("maxlength", "50");
    expect(screen.getByText(/3 \/ 50 characters/)).toBeInTheDocument();
    expect(area).toHaveAccessibleDescription(/Plain markdown/);
  });

  it("previews the markdown live", async () => {
    render(<Harness />);
    expect(screen.getByText("Nothing to preview yet.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Help text"), "**strong**");
    expect(screen.getByText("strong").tagName).toBe("STRONG");
  });

  it("wraps the selection in bold", async () => {
    render(<Harness initial="make it bold" />);
    const area = screen.getByLabelText("Help text") as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(8, 12);
    await userEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(area.value).toBe("make it **bold**");
  });

  it("turns lines into a list", async () => {
    render(<Harness initial="one" />);
    await userEvent.click(screen.getByRole("button", { name: "List" }));
    expect(
      (screen.getByLabelText("Help text") as HTMLTextAreaElement).value,
    ).toBe("- one");
  });

  it("inserts a link template", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(
      (screen.getByLabelText("Help text") as HTMLTextAreaElement).value,
    ).toBe("[link text](https://)");
  });

  it("inserts a figure chosen from the menu", async () => {
    render(<Harness />);
    await userEvent.click(
      screen.getByRole("button", { name: "Insert figure" }),
    );
    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(3);
    await userEvent.click(items[0]!);
    expect(
      (screen.getByLabelText("Help text") as HTMLTextAreaElement).value,
    ).toMatch(/!\[[^\]]+\]\(figure:[a-z-]+\)/);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("refuses an insertion that would pass the limit", async () => {
    render(<Harness initial="abcdefghij" maxLength={12} />);
    await userEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(
      (screen.getByLabelText("Help text") as HTMLTextAreaElement).value,
    ).toBe("abcdefghij");
  });
});

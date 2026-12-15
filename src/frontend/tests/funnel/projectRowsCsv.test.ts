import { describe, expect, it } from "vitest";
import { projectRowsToCsv } from "../../src/funnel/projectRowsCsv";

function bodyLine(row: Record<string, unknown>): string {
  return projectRowsToCsv([row]).split("\r\n")[1] ?? "";
}

describe("projectRowsToCsv formula safety", () => {
  it.each(["=", "+", "-", "@", "\t", "\r"])(
    "neutralises a cell starting with %j",
    (prefix) => {
      const line = bodyLine({ identifier: "P-1", title: `${prefix}cmd` });
      expect(line).toContain(`'${prefix}cmd`);
    },
  );

  it("neutralises segments after a semicolon and quotes the cell", () => {
    const line = bodyLine({
      identifier: "P-1",
      title: 'x;=HYPERLINK("http://evil.example")',
    });
    expect(line).toContain(`"x;'=HYPERLINK(""http://evil.example"")"`);
  });
});

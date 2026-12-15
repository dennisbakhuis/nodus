import { describe, expect, it } from "vitest";
import { isHttpUrl } from "../../src/shared/safeUrl";

describe("isHttpUrl", () => {
  it("accepts http and https", () => {
    expect(isHttpUrl("https://example.com/a?b=1")).toBe(true);
    expect(isHttpUrl("HTTP://example.com")).toBe(true);
    expect(isHttpUrl("  https://example.com ")).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScript:alert(1)",
    "data:text/html,<script>1</script>",
    "ftp://example.com",
    "//example.com",
    "example.com",
    "",
    null,
    undefined,
  ])("rejects %j", (value) => {
    expect(isHttpUrl(value)).toBe(false);
  });
});

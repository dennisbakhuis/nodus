import { describe, expect, it } from "vitest";
import { csvField, neutraliseCell } from "../../src/shared/csvSafety";

describe("neutraliseCell", () => {
  it.each(["=", "+", "-", "@", "\t", "\r"])(
    "prefixes a quote when a cell starts with %j",
    (prefix) => {
      expect(neutraliseCell(`${prefix}SUM(A1)`)).toBe(`'${prefix}SUM(A1)`);
    },
  );

  it("leaves ordinary text alone", () => {
    for (const text of ["", "plain", "a=b", "x - y", "'quoted"]) {
      expect(neutraliseCell(text)).toBe(text);
    }
  });

  it("neutralises each ;-separated segment", () => {
    expect(neutraliseCell('x;=HYPERLINK("http://evil.example")')).toBe(
      'x;\'=HYPERLINK("http://evil.example")',
    );
    expect(neutraliseCell("a; @b; ok")).toBe("a;' @b; ok");
  });
});

describe("neutraliseCell line breaks", () => {
  it.each(["\n", "\r", "\r\n"])("guards a formula after %j", (separator) => {
    expect(neutraliseCell(`x${separator}=cmd`)).toBe(`x${separator}'=cmd`);
  });

  it("guards every line and combines with ;", () => {
    expect(neutraliseCell("x\n=a\n@b\n ok\n+c")).toBe("x\n'=a\n'@b\n ok\n'+c");
    expect(neutraliseCell("x;y\n=a;-b")).toBe("x;y\n'=a;'-b");
  });

  it("still guards a leading carriage return and leaves plain lines alone", () => {
    expect(neutraliseCell("\r=a")).toBe("'\r'=a");
    expect(neutraliseCell("line one\nline two\r\nline three")).toBe(
      "line one\nline two\r\nline three",
    );
  });
});

describe("csvField", () => {
  it("guards a formula line inside a quoted multi-line field", () => {
    expect(csvField("x\n=cmd|' /C calc'!A0\nz")).toBe(
      "\"x\n'=cmd|' /C calc'!A0\nz\"",
    );
  });

  it("quotes fields holding a semicolon, comma, quote or line break", () => {
    expect(csvField("a;b")).toBe('"a;b"');
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("a\nb")).toBe('"a\nb"');
    expect(csvField("a\rb")).toBe('"a\rb"');
  });

  it("neutralises before quoting", () => {
    expect(csvField("x;=cmd")).toBe(`"x;'=cmd"`);
    expect(csvField("\t=cmd")).toBe("'\t=cmd");
  });

  it("leaves plain fields and numbers untouched", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("42")).toBe("42");
  });
});

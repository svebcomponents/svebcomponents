import { describe, expect, test } from "vitest";
import {
  camelizeKebabCase,
  findClosingTagNameStart,
  findScriptContentStart,
  isKebabCase,
  isValidCustomElementTagName,
  kebabize,
} from "./index";

describe("findClosingTagNameStart", () => {
  test.each(["</my-el>", "</My-El  >", "</MY-EL\t\n>"])(
    "locates %s at the end of the element span",
    (closing) => {
      const before = "prefix<my-el><my-el></my-el>";
      const code = before + closing + "suffix";
      expect(
        findClosingTagNameStart(
          code,
          { start: 6, end: before.length + closing.length },
          "my-el",
        ),
      ).toBe(before.length + 2);
    },
  );

  test.each([
    '<my-el title="</my-el>" />',
    "<my-el></my-element>",
    "<my-el></my-el",
    "<my-el>",
  ])("returns undefined without an explicit closing tag in %s", (code) => {
    expect(
      findClosingTagNameStart(code, { start: 0, end: code.length }, "my-el"),
    ).toBeUndefined();
  });
});

describe("isValidCustomElementTagName", () => {
  test.each(["my-el", "x-", "a._-1", "x--y"])("accepts %s", (name) => {
    expect(isValidCustomElementTagName(name)).toBe(true);
  });

  test.each(["element", "A-b", "a-2!", "font-face", "annotation-xml"])(
    "rejects %s",
    (name) => {
      expect(isValidCustomElementTagName(name)).toBe(false);
    },
  );
});

describe("kebabize", () => {
  test("converts camelCase to kebab-case", () => {
    expect(kebabize("camelCase")).toBe("camel-case");
  });

  test("converts multi-word camelCase to kebab-case", () => {
    expect(kebabize("ariaColIndex")).toBe("aria-col-index");
  });

  test("leaves single lowercase words unchanged", () => {
    expect(kebabize("word")).toBe("word");
  });

  test("handles consecutive uppercase letters as a single group", () => {
    expect(kebabize("URLValue")).toBe("url-value");
  });

  test("returns an empty string for an empty input", () => {
    expect(kebabize("")).toBe("");
  });
});

describe("isKebabCase", () => {
  test("accepts kebab-case strings", () => {
    expect(isKebabCase("kebab-case")).toBe(true);
  });

  test("accepts a single lowercase word", () => {
    expect(isKebabCase("word")).toBe(true);
  });

  test("accepts digits after the leading letter", () => {
    expect(isKebabCase("heading2")).toBe(true);
  });

  test("accepts digits within a kebab segment", () => {
    expect(isKebabCase("col-2")).toBe(true);
  });

  test("accepts digits mixed into a compound attribute name", () => {
    expect(isKebabCase("aria-colindex2")).toBe(true);
  });

  test("rejects strings starting with a digit", () => {
    expect(isKebabCase("2fast")).toBe(false);
  });

  test("rejects leading dashes (e.g. CSS custom properties)", () => {
    expect(isKebabCase("--css-variable")).toBe(false);
  });

  test("rejects camelCase strings", () => {
    expect(isKebabCase("camelCase")).toBe(false);
  });

  test("rejects an empty string", () => {
    expect(isKebabCase("")).toBe(false);
  });
});

describe("camelizeKebabCase", () => {
  test("converts kebab-case to camelCase", () => {
    expect(camelizeKebabCase("kebab-case")).toBe("kebabCase");
  });

  test("leaves single lowercase words unchanged", () => {
    expect(camelizeKebabCase("word")).toBe("word");
  });

  test("round-trips with kebabize for multi-word attributes", () => {
    const original = "ariaColIndex";
    expect(camelizeKebabCase(kebabize(original))).toBe(original);
  });

  test("handles digit segments", () => {
    expect(camelizeKebabCase("col-2")).toBe("col2");
  });

  test("round-trips digit segments with kebabize", () => {
    const original = "heading2";
    expect(camelizeKebabCase(kebabize(original))).toBe(original);
  });

  test("returns an empty string for an empty input", () => {
    expect(camelizeKebabCase("")).toBe("");
  });
});

describe("findScriptContentStart", () => {
  test("returns the offset right after a plain script tag", () => {
    const code = `<script>let a = 1;</script>`;
    expect(findScriptContentStart(code, { start: 0, attributes: [] })).toBe(
      "<script>".length,
    );
  });

  test("skips past an attribute value containing a `>`", () => {
    const attribute = `generics="T = Foo<'bar'>"`;
    const code = `<script lang="ts" ${attribute}>let a = 1;</script>`;
    const attributeEnd = code.indexOf(attribute) + attribute.length;
    expect(
      findScriptContentStart(code, {
        start: 0,
        attributes: [{ end: 17 }, { end: attributeEnd }],
      }),
    ).toBe(code.indexOf("let a"));
  });
});

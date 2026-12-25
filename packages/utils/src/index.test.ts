import { describe, expect, test } from "vitest";
import {
  camelizeKebabCase,
  findScriptContentStart,
  isKebabCase,
  kebabize,
  filterHostProps,
} from "./index";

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

test("filters inline handlers and raw HTML but preserves listeners and ordinary values", () => {
  const onClick = () => {};
  expect(
    filterHostProps({
      onClick,
      on: "yes",
      "data-onclick": "ok",
      online: true,
      once: "yes",
      only: "mobile",
      onboarding: "step-1",
      oncustomevent: "not a browser handler",
      onfocus: "omit",
      ontouchstart: "omit",
      onPointerDown: "omit",
      ononline: "omit",
      ONLOAD: "omit",
      innerHTML: "omit",
      outerHTML: "omit",
      dangerouslySetInnerHTML: { __html: "omit" },
      ["__proto__"]: {},
      constructor: {},
      prototype: {},
    }),
  ).toStrictEqual({
    onClick,
    on: "yes",
    "data-onclick": "ok",
    online: true,
    once: "yes",
    only: "mobile",
    onboarding: "step-1",
    oncustomevent: "not a browser handler",
  });
});

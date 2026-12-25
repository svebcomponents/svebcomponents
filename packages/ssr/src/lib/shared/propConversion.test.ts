import { describe, expect, test } from "vitest";
import {
  attributeValueToPropValue,
  propValueToAttributeValue,
} from "./propConversion.js";

describe("custom element prop conversion", () => {
  test("Boolean attributes depend on presence, even for the string false", () => {
    const definition = { type: "Boolean" } as const;
    expect(attributeValueToPropValue("false", definition)).toBe(true);
    expect(attributeValueToPropValue("", definition)).toBe(true);
    expect(attributeValueToPropValue(null, definition)).toBe(false);
    expect(propValueToAttributeValue(true, definition)).toBe("");
    expect(propValueToAttributeValue("false", definition)).toBe("");
    expect(propValueToAttributeValue(false, definition)).toBeNull();
    expect(propValueToAttributeValue(undefined, definition)).toBeNull();
  });

  test("Number attributes distinguish removal, empty strings, and malformed values", () => {
    const definition = { type: "Number" } as const;
    expect(attributeValueToPropValue(null, definition)).toBeNull();
    expect(attributeValueToPropValue("", definition)).toBe(0);
    expect(attributeValueToPropValue("no", definition)).toBeNaN();
    expect(attributeValueToPropValue("1.2e2", definition)).toBe(120);
    expect(propValueToAttributeValue(0, definition)).toBe("0");
    expect(propValueToAttributeValue(undefined, definition)).toBeNull();
  });

  test.each(["Object", "Array"] as const)(
    "round-trips JSON for %s props",
    (type) => {
      const definition = { type };
      const value = type === "Object" ? { nested: [2] } : [{ nested: 2 }];
      const serialized = propValueToAttributeValue(value, definition);
      expect(attributeValueToPropValue(serialized, definition)).toEqual(value);
      expect(attributeValueToPropValue(null, definition)).toBeNull();
      expect(attributeValueToPropValue("", definition)).toBe("");
      expect(() => attributeValueToPropValue("{", definition)).toThrow(
        SyntaxError,
      );
      expect(propValueToAttributeValue(null, definition)).toBeNull();
      expect(
        propValueToAttributeValue({ toJSON: () => undefined }, definition),
      ).toBeNull();
    },
  );

  test("defaults to raw strings and treats null as removal", () => {
    expect(attributeValueToPropValue("null", {})).toBe("null");
    expect(propValueToAttributeValue(false, {})).toBe("false");
    expect(propValueToAttributeValue(null, { type: "String" })).toBeNull();
  });
});

import { expectTypeOf, test } from "vitest";
import type Component from "@svebcomponents/e2e.basic";
import type { SimpleComponentElement } from "@svebcomponents/e2e.basic";

test("the direct component declaration types the constructor on Component.element", () => {
  expectTypeOf<typeof Component.element>().toEqualTypeOf<
    new () => SimpleComponentElement
  >();
  expectTypeOf<typeof Component>().not.toExtend<new () => unknown>();
});

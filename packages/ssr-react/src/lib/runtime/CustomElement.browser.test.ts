import { expect, test, vi } from "vitest";
import type { ReactElement } from "react";

import { jsx } from "../jsx-runtime.js";
import type { JsxCustomElementProps } from "../shared/interceptJsx.js";
import { CustomElement, JsxCustomElement } from "./CustomElement.js";

vi.mock("esm-env", () => ({ BROWSER: true }));

test("forwards the original ref to the browser host in both React APIs", () => {
  const tag = "test-ref";
  for (const ref of [vi.fn(), { current: null }]) {
    const wrapped = jsx(tag as never, {
      ref,
    }) as ReactElement<JsxCustomElementProps>;
    for (const host of [
      CustomElement({ tag, ref }),
      JsxCustomElement(wrapped.props),
    ]) {
      expect(host.type).toBe(tag);
      expect((host.props as { ref: unknown }).ref).toBe(ref);
    }
  }
});

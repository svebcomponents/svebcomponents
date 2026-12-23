/**
 * The development counterpart to `./jsx-runtime.react-server.js`. See its
 * documentation.
 */
import { Fragment, jsxDEV as reactJsxDev } from "react/jsx-dev-runtime";
import type { ReactElement } from "react";

import { JsxCustomElement } from "./runtime/AsyncCustomElement.js";
import { interceptJsx } from "./shared/interceptJsx.js";

export { Fragment };
export type { JSX } from "react/jsx-dev-runtime";

export const jsxDEV: typeof reactJsxDev = (
  type,
  props,
  key,
  isStatic,
  source,
  self,
) =>
  interceptJsx(
    (t, p, k) => reactJsxDev(t, p, k, isStatic, source, self),
    JsxCustomElement,
    type,
    props,
    key,
  ) as ReactElement;

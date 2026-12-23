import {
  collectResult,
  type ThunkedRenderResult,
  type Thunk,
} from "@lit-labs/ssr/lib/render-result.js";
import {
  isKebabCase,
  camelizeKebabCase,
  isReservedHostProp,
} from "@svebcomponents/utils";

import type { ElementRenderer } from "@lit-labs/ssr";

import { isValidCustomElementTagName, isValidAttributeName } from "./html.js";
import { ElementRendererRegistry } from "./rendererRegistry.js";
import { RESERVED_PROP_NAMES } from "../shared/customElementProps.js";
import { createRenderInfo } from "./renderInfo.js";

/**
 * The host-framework-neutral result of server-rendering one custom element.
 *
 * A host integration emits these two pieces around its own children:
 * the attributes go on the custom element tag, and `shadowTemplate` is
 * inserted as the element's *first* child so the HTML parser adopts it into
 * a shadow root before hydration runs.
 */
export interface RenderedCustomElement {
  /**
   * Host attributes as a raw name→value record. Values are unescaped — the
   * host framework's own attribute serialization is expected to escape them.
   */
  attributes: Record<string, string>;
  /**
   * A complete `<template shadowrootmode="open">…</template>` string, for
   * hosts that emit raw markup (Svelte's `{@html}`, React's
   * `dangerouslySetInnerHTML`). Content is already escaped by the element
   * renderer.
   */
  shadowTemplate: string;
  /**
   * The shadow root's inner markup without the surrounding `<template>`, for
   * hosts that build the template element themselves and need to fill it
   * (Vue's `innerHTML` prop, for instance). Same escaping guarantees as
   * {@link shadowTemplate}.
   */
  shadowContent: string;
}

/**
 * Thrown by {@link renderCustomElementSync} when the element's renderer turns
 * out to be asynchronous — an async `SsrPrepare` hook, or a component that
 * awaits while rendering.
 *
 * Host integrations whose SSR pipeline cannot await (React's synchronous
 * `renderToString`, for instance) catch this to fall back to client-only
 * rendering, while letting genuine render errors propagate.
 */
export class AsyncRendererError extends Error {
  override readonly name = "AsyncRendererError";

  constructor(
    readonly tagName: string,
    override readonly cause: unknown,
  ) {
    super(
      `<${tagName}> renders asynchronously and cannot be rendered through the synchronous path. ` +
        "Use renderCustomElement (async) from an await-capable host, or let the host fall back to client-only rendering.",
    );
  }
}

/**
 * Looks up the registered renderer for `tagName`, applies `props` to it, and
 * returns it alongside its shadow `RenderResult` stream.
 *
 * Whether that stream can be collected synchronously depends on the
 * component: a renderer whose `SsrPrepare` hook returns a promise, or whose
 * component genuinely awaits while rendering, yields promises into the
 * stream and therefore requires {@link renderCustomElement}.
 */
const startRender = (
  tagName: string,
  props: Record<string, unknown>,
  mode: "sync" | "async",
) => {
  if (!isValidCustomElementTagName(tagName)) {
    throw new Error(`Invalid custom element tag name: ${tagName}`);
  }

  const ctor = customElements.get(tagName);
  if (!ctor) throw new Error(`Custom element ${tagName} not found`);

  // Lit matchers can select by attribute as well as by class or tag.
  // Read user-supplied getters only once, and preserve the original order
  // when applying interleaved attributes and properties to the renderer.
  const entries = Object.entries(props).filter(
    ([name, value]) =>
      !RESERVED_PROP_NAMES.has(name) && !isReservedHostProp(name, value),
  );
  const attributes = new Map<string, string>();
  for (const [key, value] of entries) {
    if (typeof value === "string" && isKebabCase(key))
      attributes.set(key, value);
  }
  const CustomElementRendererCtor = ElementRendererRegistry.get(
    ctor,
    tagName,
    attributes,
  );
  if (!CustomElementRendererCtor)
    throw new Error(`Custom element renderer for ${tagName} not found`);
  const renderer = new CustomElementRendererCtor(tagName);

  for (const [key, value] of entries) {
    if (typeof value === "string" && isKebabCase(key)) {
      renderer.setAttribute(key, value);
      continue;
    }
    if (isKebabCase(key)) {
      renderer.setProperty(camelizeKebabCase(key), value);
      continue;
    }
    renderer.setProperty(key, value);
  }

  // A real RenderInfo, not a stub: a renderer whose shadow content is itself a
  // template (LitElementRenderer calls `renderValue(value, renderInfo)`) reads
  // it, and nested custom elements are resolved through its `elementRenderers`.
  const renderInfo = createRenderInfo(ElementRendererRegistry.getAll(), mode);
  renderer.connectedCallback();
  renderInfo.customElementInstanceStack.push(renderer);
  renderInfo.customElementHostStack.push(renderer);

  const shadowStream = renderer.renderShadow(renderInfo);
  if (!shadowStream) throw new Error(`Shadow stream for ${tagName} not found`);

  return { renderer, shadowStream };
};

/**
 * Reads the renderer's host attributes as a name→value record.
 *
 * This is deliberately expressed in terms of Lit's `ElementRenderer` surface
 * alone — `element.attributes` — rather than any svebcomponents-specific
 * method, so *any* conforming `ElementRenderer` can be driven by this module.
 * It is the same thing `@lit-labs/ssr-react` does to turn a renderer's
 * attributes into host props.
 *
 * A renderer that emulates its element instead of instantiating one (Lit's
 * own `FallbackRenderer`, for instance) exposes no `element`; it simply
 * contributes no attributes, again matching Lit's behavior.
 */
const attributesRecord = (
  renderer: ElementRenderer,
): Record<string, string> => {
  const attributes: Record<string, string> = {};
  const element = renderer.element;
  if (element === undefined) return attributes;

  for (const { name, value } of Array.from(element.attributes)) {
    // Names bypass the renderer's own serializer on this path, and can come
    // from runtime custom-element inputs, so they are validated here.
    if (!isValidAttributeName(name)) {
      throw new Error(`Invalid SSR attribute name: ${name}`);
    }
    if (!RESERVED_PROP_NAMES.has(name) && !isReservedHostProp(name, value))
      attributes[name] = value;
  }
  return attributes;
};

/**
 * Lit's collectResultSync throws as soon as it sees a promise, leaving any
 * eventual rejection unhandled. Observe it before the sync host falls back.
 * The async path still awaits the original result and reports the failure.
 */
const collectShadowSync = (
  stream: ThunkedRenderResult,
  tagName: string,
): string => {
  let shadow = "";
  for (const chunk of stream) {
    let value: string | Thunk | ReturnType<Thunk> = chunk;
    while (typeof value === "function") value = value();
    if (typeof value === "string") shadow += value;
    else if (Array.isArray(value)) shadow += collectShadowSync(value, tagName);
    else if (value !== undefined) {
      void Promise.resolve(value).catch(() => {});
      throw new AsyncRendererError(
        tagName,
        new Error("Cannot collect a promise synchronously"),
      );
    }
  }
  return shadow;
};

const toResult = (
  renderer: ElementRenderer,
  shadow: string,
): RenderedCustomElement => ({
  attributes: attributesRecord(renderer),
  shadowTemplate: `<template shadowrootmode="open">${shadow}</template>`,
  shadowContent: shadow,
});

/**
 * Server-renders a custom element, collecting its shadow content
 * synchronously.
 *
 * Throws if the component renders asynchronously (an async `SsrPrepare` hook,
 * or a component that awaits while rendering). Host integrations that can
 * await should use {@link renderCustomElement} instead; ones that cannot
 * should treat the throw as a signal to fall back to client-only rendering.
 */
export const renderCustomElementSync = (
  tagName: string,
  props: Record<string, unknown>,
): RenderedCustomElement => {
  const { renderer, shadowStream } = startRender(tagName, props, "sync");
  let shadow: string;
  try {
    shadow = collectShadowSync(shadowStream, tagName);
  } catch (error) {
    // Svelte's lazy getters report async work with this error code.
    if (
      error instanceof Error &&
      /^await_invalid(?:\n|$)/.test(error.message)
    ) {
      throw new AsyncRendererError(tagName, error);
    }
    throw error;
  }
  return toResult(renderer, shadow);
};

/**
 * Server-renders a custom element, awaiting asynchronous shadow content.
 *
 * Accepts both synchronous and asynchronous renderers, so host integrations
 * whose SSR pipeline can await (Vue's `renderToString`, for instance) should
 * prefer this over {@link renderCustomElementSync}.
 */
export const renderCustomElement = async (
  tagName: string,
  props: Record<string, unknown>,
): Promise<RenderedCustomElement> => {
  const { renderer, shadowStream } = startRender(tagName, props, "async");
  const shadow = await collectResult(shadowStream);
  return toResult(renderer, shadow);
};

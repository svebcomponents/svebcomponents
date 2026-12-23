import type { AST } from "svelte/compiler";
import type { PrimitiveType } from "./types.js";

export interface SvelteOptions {
  // an index within the svelte:options element, where can be injected without causing syntax errors
  attributeInjectIndex: number;
  customElementOptions: {
    propertyInjectIndex: number;
    // position right after the last existing property (0 for an empty
    // object) — used to detect an existing trailing comma before appending
    lastPropertyEnd: number;
    // true when the user already provides their own `extend` — we must not inject a second one
    hasExtend: boolean;
    // the custom element tag from `tag: "my-el"`. Injection never needs this
    // (it only ever appends alongside an existing `tag`), but metadata
    // consumers key everything off the tag name, so it is extracted here
    // rather than re-parsing svelte:options elsewhere. `null` when the object
    // form omits `tag` — svelte rejects a non-literal tag at parse time, so a
    // present tag is always a statically-known string.
    tag: string | null;
    props: {
      propsStart: number;
      propsEnd: number;
      propValues: Record<
        string,
        {
          attribute?: string;
          reflect?: boolean;
          type?: PrimitiveType;
        }
      >;
    } | null;
  } | null;
  // Present when `<svelte:options customElement="tag-name" />` (the string
  // shorthand form) was found — a plain string literal tag with no other
  // options. `attributeStart`/`attributeEnd` cover the whole
  // `customElement="tag-name"` attribute (name, `=`, and quotes), so callers
  // can replace it wholesale with the expanded object form.
  stringFormTag?: {
    value: string;
    attributeStart: number;
    attributeEnd: number;
  };
  // true when the bare `customElement` boolean shorthand, or a
  // dynamically-interpolated string tag (e.g. `customElement="{x}"`), was
  // found. Neither carries enough information to safely rewrite, and a
  // `customElement` attribute is already present, so we must not inject a
  // second one (a Svelte compile error) — callers need to bail out of any
  // further svelte:options mutation in this case.
  hasUnsupportedCustomElementForm?: boolean;
}

export const extractSvelteOptions = (
  svelteOptions: AST.SvelteOptions | null,
): SvelteOptions | null => {
  if (!svelteOptions) return null;

  // Both self-closing and paired tags accept attributes after the name.
  const attributeInjectIndex = svelteOptions.start + "<svelte:options".length;
  const attribute = svelteOptions.attributes.find(
    (attr) => attr.name === "customElement",
  );
  if (!attribute) return { attributeInjectIndex, customElementOptions: null };

  // Quoting an expression wraps it in an array of chunks. Svelte accepts
  // both customElement={{ ... }} and customElement="{{ ... }}".
  const value = Array.isArray(attribute.value)
    ? attribute.value.length === 1
      ? attribute.value[0]
      : undefined
    : attribute.value;
  if (value && value !== true && value.type === "Text") {
    return {
      attributeInjectIndex,
      customElementOptions: null,
      stringFormTag: {
        value: value.data,
        attributeStart: attribute.start,
        attributeEnd: attribute.end,
      },
    };
  }
  const expression = value && value !== true ? value.expression : undefined;
  if (
    expression?.type !== "ObjectExpression" ||
    !("end" in expression && typeof expression.end === "number")
  ) {
    return {
      attributeInjectIndex,
      customElementOptions: null,
      hasUnsupportedCustomElementForm: true,
    };
  }

  // The parser already validates and normalizes tag, extend and prop
  // options. Only the edit positions need to come from the raw expression.
  const options = svelteOptions.customElement;
  const props = expression.properties.find(
    (property) =>
      property.type === "Property" &&
      property.key.type === "Identifier" &&
      property.key.name === "props",
  );
  const last = expression.properties.at(-1);
  return {
    attributeInjectIndex,
    customElementOptions: {
      propertyInjectIndex: expression.end - 1,
      lastPropertyEnd:
        last && "end" in last && typeof last.end === "number" ? last.end : 0,
      hasExtend: options?.extend !== undefined,
      tag: options?.tag ?? null,
      props:
        props &&
        "start" in props &&
        typeof props.start === "number" &&
        "end" in props &&
        typeof props.end === "number"
          ? {
              propsStart: props.start,
              propsEnd: props.end,
              propValues: Object.assign(Object.create(null), options?.props),
            }
          : null,
    },
  };
};

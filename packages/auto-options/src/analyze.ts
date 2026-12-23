import { parse } from "svelte/compiler";
import { findScriptContentStart } from "@svebcomponents/utils";
import type {
  InferredSvelteOptionProps,
  TypeDeclaration,
  TypedVariableDeclarator,
} from "./types.js";
import { inferProps, resolvePropsTypeMembers } from "./inferProps.js";
import {
  extractSvelteOptions,
  type SvelteOptions,
} from "./extractSvelteOptionsProps.js";
import {
  extractComponentDescription,
  extractCssProperties,
  extractEvents,
  extractPropDefaults,
  extractPropDocs,
  extractLocalTypes,
  extractSlots,
  extractTypeImports,
  mergeDocumented,
  type ComponentMetadata,
  type CssPropertyMetadata,
  type PropMetadata,
  type SlotMetadata,
} from "./metadata.js";

export type {
  ComponentMetadata,
  CssPropertyMetadata,
  EventMetadata,
  LocalTypeDeclaration,
  PropMetadata,
  SlotMetadata,
  TypeImport,
} from "./metadata.js";

/**
 * Infrastructure components (like `@svebcomponents/ssr`'s HydrationHost) opt
 * out of processing by including this marker. Transforming them would inject
 * bogus custom element options and, worse, circular imports back into the
 * runtime — and they are not part of any package's public element surface,
 * so metadata consumers must skip them too.
 */
export const IGNORE_MARKER = "svebcomponents:auto-options-ignore";

export interface AnalyzedComponent {
  /**
   * The statically-known custom element tag, from either the string
   * shorthand (`customElement="my-el"`) or the object form's `tag`
   * property. `null` when the component does not declare a custom element,
   * or declares one whose tag cannot be resolved at build time.
   */
  tagName: string | null;
  /**
   * The inferred prop metadata, keyed by prop name. Assembled from
   * `<svelte:options>`, TypeScript types and the `$props()` destructuring —
   * see `inferProps.ts` for the precedence rules.
   */
  props: InferredSvelteOptionProps;
  /** The raw `<svelte:options>` extraction, carrying injection positions. */
  svelteOptions: SvelteOptions | null;
  /**
   * Source offset right after the instance `<script ...>` tag's closing `>`,
   * or `null` when the component has no instance script. Injection targets
   * this position; metadata consumers ignore it.
   */
  scriptContentStart: number | null;
  /** Whether a `$props()` declaration was found in the instance script. */
  hasPropsDeclaration: boolean;
  /**
   * The component's documented public surface — props, slots, events and CSS
   * custom properties. Injection ignores this entirely; it exists for the
   * manifest and the generated type declarations.
   */
  metadata: ComponentMetadata;
}

/**
 * Parses a Svelte component and derives everything svebcomponents knows about
 * its custom element surface, without mutating anything.
 *
 * This is deliberately free of both bundler and output concerns: the
 * `auto-options` transform uses it to drive code injection, while the manifest
 * generator uses it to describe the element for consumers. Keeping one
 * analyzer means the two can never disagree about what a component exposes.
 *
 * Returns `null` when the file opts out of processing. Invalid components
 * surface Svelte’s parse errors with their original source positions.
 */
export const analyzeComponent = (
  code: string,
  id: string,
): AnalyzedComponent | null => {
  if (code.includes(IGNORE_MARKER)) {
    return null;
  }

  // Svelte strips a leading BOM before calculating positions. Substitute a
  // space so source slices and MagicString edits still address the input.
  const root = parse(code.replace(/^\uFEFF/, " "), {
    filename: id,
    modern: true,
  });
  const { instance, options } = root;

  const svelteOptions = extractSvelteOptions(options);

  let propsDeclaration: TypedVariableDeclarator | undefined;
  const typeDeclarations: TypeDeclaration[] = [];
  // Both scripts can declare types visible to the instance. Only the
  // instance can call $props(). The public Svelte AST omits TS nodes.
  for (const script of [instance, root.module]) {
    if (!script) continue;
    type Statement = (typeof script.content.body)[number] | TypeDeclaration;
    for (const statement of script.content.body as Statement[]) {
      const node =
        statement.type === "ExportNamedDeclaration"
          ? (statement.declaration as Statement | null)
          : statement;
      if (
        node?.type === "TSInterfaceDeclaration" ||
        node?.type === "TSTypeAliasDeclaration"
      ) {
        typeDeclarations.push(node);
      } else if (node?.type === "VariableDeclaration" && script === instance) {
        for (const declaration of node.declarations) {
          const init = declaration.init;
          if (
            init?.type === "CallExpression" &&
            init.callee.type === "Identifier" &&
            init.callee.name === "$props"
          ) {
            propsDeclaration = declaration as TypedVariableDeclarator;
          }
        }
      }
    }
  }

  const typesByName = new Map(
    typeDeclarations.map((type) => [type.id.name, type]),
  );
  const members = resolvePropsTypeMembers(propsDeclaration, typesByName);
  const props = inferProps(
    svelteOptions,
    propsDeclaration,
    members,
    typesByName,
  );

  return {
    tagName:
      svelteOptions?.stringFormTag?.value ??
      svelteOptions?.customElementOptions?.tag ??
      null,
    props,
    svelteOptions,
    scriptContentStart: instance
      ? findScriptContentStart(code, instance)
      : null,
    hasPropsDeclaration: propsDeclaration !== undefined,
    metadata: buildMetadata(
      code,
      root,
      props,
      propsDeclaration,
      typeDeclarations,
      members,
    ),
  };
};

/**
 * Assembles the documented public surface, merging what was inferred from the
 * code with what the author documented in JSDoc. Documentation only ever adds
 * description text or declares a member the scan could not see — it never
 * overrides an inferred attribute name, type or reflection setting.
 */
const buildMetadata = (
  code: string,
  root: ReturnType<typeof parse>,
  inferredProps: InferredSvelteOptionProps,
  propsDeclaration: TypedVariableDeclarator | undefined,
  typeDeclarations: TypeDeclaration[],
  members: ReturnType<typeof resolvePropsTypeMembers>,
): ComponentMetadata => {
  const { description, tags } = extractComponentDescription(root["fragment"]);
  const propDocs = extractPropDocs(code, members);
  const propDefaults = extractPropDefaults(code, propsDeclaration);

  const props: PropMetadata[] = Object.entries(inferredProps).map(
    ([name, prop]) => {
      const docs = propDocs.get(name);
      const propertyOnly = prop.isNonSerializable === true;
      return {
        name,
        ...(propertyOnly ? {} : { attribute: prop.attributeName }),
        reflects: prop.isReflected === true,
        ...(propertyOnly ? {} : { type: prop.type }),
        ...(docs?.typeText ? { typeText: docs.typeText } : {}),
        ...(docs?.description ? { description: docs.description } : {}),
        ...(propDefaults.has(name) ? { default: propDefaults.get(name) } : {}),
        propertyOnly,
        optional: docs?.optional ?? propDefaults.has(name),
      };
    },
  );

  const tagValues = (tag: string) =>
    tags.filter((entry) => entry.tag === tag).map((entry) => entry.value);

  return {
    ...(description ? { description } : {}),
    props,
    slots: mergeDocumented(
      extractSlots(root["fragment"]),
      // `@slot name - description`; the default slot is documented as `@slot -`
      tagValues("slot"),
      (name): SlotMetadata => ({ name }),
    ),
    events: mergeDocumented(
      extractEvents(code, root),
      // `@event name - description`
      tagValues("event"),
      (name) => ({ name }),
    ),
    cssProperties: mergeDocumented(
      extractCssProperties(root["css"]),
      // both spellings are in common use across the custom elements ecosystem
      [...tagValues("cssprop"), ...tagValues("cssproperty")],
      (name): CssPropertyMetadata => ({ name }),
    ),
    localTypes: extractLocalTypes(code, typeDeclarations),
    imports: [
      ...extractTypeImports(code, root["instance"]),
      ...extractTypeImports(code, root["module"]),
    ],
  };
};

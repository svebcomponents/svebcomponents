import fs from "node:fs/promises";

import { parse } from "@astrojs/compiler";
import type { Plugin } from "vite";
import MagicString from "magic-string";
import {
  findClosingTagNameStart,
  isValidCustomElementTagName,
} from "@svebcomponents/utils";

import {
  WRAPPER_COMPONENT_NAME,
  TAG_NAME_PROP,
} from "../shared/wrapperName.js";

const WRAPPER_SOURCE_PACKAGE = "@svebcomponents/ssr-astro/component";

/**
 * The subset of `@astrojs/compiler`'s AST this plugin walks.
 *
 * The compiler also classifies reserved dashed SVG names as custom
 * elements, so apply the shared tag validation before rewriting.
 */
interface AstroNode {
  type: string;
  name?: string;
  children?: AstroNode[];
  attributes?: AstroNode[];
  kind?: string;
  position?: {
    start: { offset: number };
    end?: { offset: number };
  };
}

export interface VitePluginSvebcomponentsSsrAstroOptions {
  /**
   * Restricts the rewrite to these tag names. By default every custom element
   * in an `.astro` template is routed through the wrapper. Pass an explicit
   * list to leave other custom elements — a third-party web component with no
   * registered `ElementRenderer` — rendering as plain tags.
   */
  tags?: string[];
}

/**
 * Rewrites custom element tags in `.astro` templates so they render through
 * the wrapper component, which emits declarative shadow DOM for them.
 *
 * ```ts
 * import svebcomponents from "@svebcomponents/ssr-astro";
 *
 * export default defineConfig({
 *   integrations: [svebcomponents()],
 * });
 * ```
 *
 * The integration wires this plugin up; it is exported separately for apps
 * that would rather manage their Vite config directly.
 */
export const vitePluginSvebcomponentsSsrAstro = (
  options: VitePluginSvebcomponentsSsrAstroOptions = {},
): Plugin => {
  const allowedTags = options.tags ? new Set(options.tags) : undefined;

  return {
    name: "vite-plugin-svebcomponents-ssr-astro",
    enforce: "pre",

    /**
     * The rewrite happens in `load`, not `transform`, and that is load-bearing.
     *
     * Astro compiles `.astro` to JavaScript in its own `transform` hook, and
     * its plugin is also `enforce: "pre"` — registered ahead of any plugin an
     * integration contributes. A `transform` here would therefore receive
     * already-compiled JavaScript, with no custom element tags left to rewrite.
     *
     * Astro's `load` hook, by contrast, only serves its virtual `?astro=…`
     * sub-requests and returns null for the component file itself. Supplying
     * that file's contents here means Astro's compiler transforms the
     * rewritten source, whatever the plugin order happens to be.
     */
    async load(id) {
      // Astro re-requests parts of a component with a query suffix
      // (`?astro&type=script&…`), which it serves from its own compile cache.
      const [filename, query] = id.split("?");
      if (!filename?.endsWith(".astro") || filename.startsWith("\0"))
        return null;
      if (query !== undefined && /(^|&)(astro|raw|url)(&|=|$)/.test(query))
        return null;

      const code = await fs.readFile(filename, "utf8");
      const { ast } = await parse(code, { position: true });

      const magicString = new MagicString(code);
      const offset = sourceOffsets(code);
      let wrapper = WRAPPER_COMPONENT_NAME;
      let suffix = 0;
      while (code.includes(wrapper))
        wrapper = WRAPPER_COMPONENT_NAME + ++suffix;
      let changed = false;

      const visit = (node: AstroNode, html = true) => {
        if (
          html &&
          node.type === "custom-element" &&
          node.name !== undefined &&
          isValidCustomElementTagName(node.name) &&
          (!allowedTags || allowedTags.has(node.name))
        ) {
          if (rewriteElement(node, magicString, wrapper, offset))
            changed = true;
        }
        const childHtml =
          node.name === "foreignObject" ||
          (html && node.name !== "svg" && node.name !== "math");
        for (const child of node.children ?? []) visit(child, childHtml);
      };
      visit(ast as AstroNode);

      // Returning the untouched source rather than null keeps this hook the
      // single loader for `.astro` files, so behavior does not differ between
      // components that contain custom elements and ones that do not.
      if (!changed) return code;

      injectWrapperImport(ast as AstroNode, magicString, wrapper, offset);

      return magicString.toString();
    },
  };
};

/**
 * @astrojs/compiler 2 reports UTF-8 bytes. MagicString indexes UTF-16 code
 * units. Build the translation once, only when these differ.
 */
const sourceOffsets = (source: string) => {
  const size = Buffer.byteLength(source);
  if (size === source.length) return (byte: number) => byte;

  const offsets = new Uint32Array(size + 1);
  let byte = 0;
  let index = 0;
  for (const character of source) {
    byte += Buffer.byteLength(character);
    index += character.length;
    offsets[byte] = index;
  }
  return (byte: number) => offsets[byte] ?? source.length;
};

/**
 * Replaces an element's opening (and, when present, closing) tag name with the
 * wrapper component's, passing the original tag name along as a prop.
 */
const rewriteElement = (
  node: AstroNode,
  magicString: MagicString,
  wrapper: string,
  offset: (byte: number) => number,
): boolean => {
  const code = magicString.original;
  const tag = node.name;
  if (tag === undefined || !node.position?.end) {
    return false;
  }

  const start = offset(node.position.start.offset);
  if (!code.startsWith("<" + tag, start)) return false;
  const openingNameStart = start + 1;
  magicString.overwrite(
    openingNameStart,
    openingNameStart + tag.length,
    wrapper,
    { storeName: true },
  );
  // The compiler locates each spread at the start of its expression.
  // Keep the template tag authoritative even if a spread includes _tagName.
  const spread = node.attributes
    ?.filter((attr) => attr.kind === "spread")
    .at(-1);
  let insertAt = openingNameStart + tag.length;
  if (spread) {
    if (!spread.position || !spread.name)
      throw new Error("Cannot locate Astro spread on <" + tag + ">");
    const expressionStart = offset(spread.position.start.offset);
    const end = expressionStart + spread.name.length;
    if (code[end] !== "}" || !code.startsWith(spread.name, expressionStart))
      throw new Error("Cannot locate end of Astro spread on <" + tag + ">");
    insertAt = end + 1;
  }
  magicString.appendLeft(insertAt, ` ${TAG_NAME_PROP}="${tag}"`);

  // The compiler counts the closing tag as "</name>" even when there
  // is whitespace before '>'. Self-closing nodes may have a synthetic
  // end inside the opening tag, so only change a verified closing name.
  let end = offset(node.position.end.offset);
  while (end < code.length && /\s/.test(code[end - 1]!)) end++;
  const close = findClosingTagNameStart(code, { start, end }, tag);
  if (close !== undefined) {
    magicString.overwrite(close, close + tag.length, wrapper, {
      storeName: true,
    });
  }

  return true;
};

/**
 * Imports the wrapper component into the file's frontmatter, creating a
 * frontmatter block when the component has none.
 */
const injectWrapperImport = (
  ast: AstroNode,
  magicString: MagicString,
  wrapper: string,
  offset: (byte: number) => number,
) => {
  const code = magicString.original;
  const importStatement = `import ${wrapper} from "${WRAPPER_SOURCE_PACKAGE}";`;

  const frontmatter = ast.children?.find(
    (child) => child.type === "frontmatter",
  );
  const start = frontmatter?.position?.start.offset;

  if (frontmatter && start !== undefined) {
    // insert just after the opening `---`
    const fenceEnd = code.indexOf("---", offset(start)) + 3;
    magicString.appendLeft(fenceEnd, `\n${importStatement}`);
    return;
  }

  magicString.prepend(`---\n${importStatement}\n---\n`);
};

export default vitePluginSvebcomponentsSsrAstro;

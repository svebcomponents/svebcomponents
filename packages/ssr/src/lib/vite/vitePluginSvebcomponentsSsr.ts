import type { Plugin, ResolvedConfig, UserConfig } from "vite";
import { parse, type AST } from "svelte/compiler";
import { walk } from "zimmerframe";
import MagicString from "magic-string";

import {
  findClosingTagNameStart,
  findScriptContentStart,
} from "@svebcomponents/utils";

import {
  mayBeCustomElementTagName,
  isValidCustomElementTagName,
} from "../shared/customElementName.js";

const WRAPPER_COMPONENT_NAME = "CustomElementWrapper";
const WRAPPER_SOURCE_PACKAGE = "@svebcomponents/ssr/wrapper-component";
const ASYNC_WRAPPER_SOURCE_PACKAGE =
  "@svebcomponents/ssr/async-wrapper-component";
const WRAPPER_TAG_NAME_PROP = "_tagName";
const OWN_PACKAGE_NAME = "@svebcomponents/ssr";

interface VitePluginSvebcomponentsSsrOptions {
  /**
   * Use the async SSR wrapper. When omitted, this is auto-detected from the
   * host app's vite-plugin-svelte options: an app compiled with
   * `compilerOptions.experimental.async` needs the async wrapper (the sync
   * wrapper's render path rejects async component output), and an app
   * without it cannot compile the async wrapper. Set explicitly only to
   * override the detection.
   *
   * Svelte 6 TODO: revisit once async rendering is no longer configured
   * through `compilerOptions.experimental.async`.
   */
  async?: boolean;
  /**
   * Additional package names (or patterns) to add to Vite's
   * `ssr.noExternal`, alongside `@svebcomponents/ssr` itself (added
   * automatically). Use this for dependencies that ship source Vite must
   * process instead of loading through Node's SSR externalization.
   */
  noExternal?: (string | RegExp)[];
}

/**
 * Reads whether the host app compiles with `experimental.async` from
 * vite-plugin-svelte's plugin api (populated in its `configResolved`, so it
 * must only be called from later hooks such as `transform`).
 */
const detectExperimentalAsync = (
  config: ResolvedConfig | undefined,
): boolean => {
  for (const plugin of config?.plugins ?? []) {
    if (!plugin.name.startsWith("vite-plugin-svelte")) continue;
    const api = (
      plugin as {
        api?: {
          options?: {
            compilerOptions?: { experimental?: { async?: boolean } };
          };
        };
      }
    ).api;
    const experimentalAsync =
      api?.options?.compilerOptions?.experimental?.async;
    if (experimentalAsync !== undefined) return experimentalAsync === true;
  }
  return false;
};

/**
 * A slot on a wrapper's light DOM child is a native slot, not a Svelte 4
 * component slot. A spread keeps Svelte from consuming the attribute. Use
 * source spans for expressions and decoded text for literal parts.
 */
const transformSlotAttribute = (
  node: AST.RegularElement,
  magicString: MagicString,
): void => {
  const slot = node.attributes.find(
    (attr): attr is AST.Attribute =>
      attr.type === "Attribute" && attr.name === "slot",
  );
  if (!slot) return;

  const parts =
    slot.value === true
      ? []
      : Array.isArray(slot.value)
        ? slot.value
        : [slot.value];
  const values = parts.map((part) => {
    if (part.type === "Text") return JSON.stringify(part.data);
    // The shorthand {slot} has no '=' and its expression span omits the braces.
    if (magicString.original[slot.start] === "{") return "slot";
    const source = magicString.original.slice(part.start + 1, part.end - 1);
    return parts.length === 1 ? `(${source})` : `((${source}) ?? "")`;
  });
  const value = values.length === 1 ? values[0] : ['""', ...values].join(" + ");
  magicString.overwrite(slot.start, slot.end, `{...{slot: ${value}}}`, {
    storeName: true,
  });
};

function vitePluginSvebcomponentsSsr(
  options: VitePluginSvebcomponentsSsrOptions = {},
): Plugin {
  let resolvedConfig: ResolvedConfig | undefined;
  // resolved lazily on first use: an explicit option wins; otherwise detect
  // from vite-plugin-svelte, whose api is populated during configResolved
  let useAsyncWrapper: boolean | undefined = options.async;
  const importStatement = (name: string) => {
    useAsyncWrapper ??= detectExperimentalAsync(resolvedConfig);
    const wrapperSourcePackage = useAsyncWrapper
      ? ASYNC_WRAPPER_SOURCE_PACKAGE
      : WRAPPER_SOURCE_PACKAGE;
    return `import ${name} from '${wrapperSourcePackage}';\n`;
  };

  return {
    name: "vite-plugin-svelte-webcomponent-wrapper",
    enforce: "pre",

    config(): Omit<UserConfig, "plugins"> {
      // @svebcomponents/ssr ships raw `.svelte` files behind its
      // wrapper-component/async-wrapper-component export conditions (see
      // this package's package.json `exports`). Node's SSR externalization
      // can't load a `.svelte` file directly (ERR_UNKNOWN_FILE_EXTENSION),
      // so this package must always be routed through Vite's own transform
      // pipeline instead of the default externalize-and-require path.
      return {
        ssr: {
          noExternal: [OWN_PACKAGE_NAME, ...(options.noExternal ?? [])],
        },
      };
    },

    configResolved(config) {
      resolvedConfig = config;
    },

    async transform(code, id) {
      if (!id.endsWith(".svelte")) {
        return null;
      }

      // Svelte strips a leading BOM before calculating AST positions.
      const { instance, fragment, module } = parse(
        code.replace(/^\uFEFF/, " "),
        {
          filename: id,
          modern: true,
        },
      );

      const magicString = new MagicString(code);
      let shouldAddImport = false;
      // Avoid shadowing a component or binding already used by the host.
      let wrapper = WRAPPER_COMPONENT_NAME;
      let suffix = 0;
      while (code.includes(wrapper))
        wrapper = WRAPPER_COMPONENT_NAME + ++suffix;

      walk(
        fragment as AST.SvelteNode,
        { inWrapper: false, html: true },
        {
          Component(_node, { next, state }) {
            // A nested Svelte component owns its own legacy named slots.
            next({ ...state, inWrapper: false });
          },
          RegularElement(node, { next, state }) {
            if (state.inWrapper) transformSlotAttribute(node, magicString);

            const tag = node.name;
            const html =
              tag === "foreignObject" ||
              (state.html && tag !== "svg" && tag !== "math");
            if (
              !html ||
              !mayBeCustomElementTagName(tag) ||
              !isValidCustomElementTagName(tag)
            ) {
              // Keep the wrapper context: a slot attribute on a deeper
              // descendant of a custom element (e.g. inside a <div>) must
              // still be rewritten. Only a nested Svelte component resets it.
              next({ html, inWrapper: state.inWrapper });
              return;
            }

            const start = node.start + 1;
            magicString.overwrite(start, start + tag.length, wrapper, {
              storeName: true,
            });
            // A spread may contain arbitrary prop names. Keep the tag chosen by
            // the template even when a spread happens to contain _tagName.
            const last = node.attributes.at(-1);
            const insertAt =
              last &&
              node.attributes.some((attr) => attr.type === "SpreadAttribute")
                ? last.end
                : start + tag.length;
            magicString.appendLeft(
              insertAt,
              ` ${WRAPPER_TAG_NAME_PROP}="${tag}"`,
            );

            const close = findClosingTagNameStart(code, node, tag);
            if (close !== undefined) {
              magicString.overwrite(close, close + tag.length, wrapper, {
                storeName: true,
              });
            }
            shouldAddImport = true;
            next({ html, inWrapper: true });
          },
        },
      );

      if (shouldAddImport) {
        const scriptNode = instance;
        if (scriptNode) {
          magicString.appendLeft(
            findScriptContentStart(code, scriptNode),
            importStatement(wrapper),
          );
        } else {
          // Both script blocks must use the same language.
          const lang = module?.attributes.find((attr) => attr.name === "lang");
          const language = lang ? " " + code.slice(lang.start, lang.end) : "";
          magicString.prepend(
            `<script${language}>\n${importStatement(wrapper)}</script>\n`,
          );
        }
      }

      if (!magicString.hasChanged()) {
        return null;
      }

      return {
        code: magicString.toString(),
        map: magicString.generateMap({
          source: id,
          file: id,
          includeContent: true,
        }),
      };
    },
  };
}

export default vitePluginSvebcomponentsSsr;

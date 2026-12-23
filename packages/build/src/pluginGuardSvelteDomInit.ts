import MagicString from "magic-string";
import type { Plugin } from "rolldown";

/**
 * Svelte 5.59+ compiles components with a side-effect import of
 * svelte/internal/init-operations. Its browser entry eagerly reads window,
 * document and browser DOM prototypes. The generated SSR renderer imports
 * that same browser bundle in Node to obtain Component.element. The shim
 * implements element registration, but it doesn't provide a browser DOM.
 *
 * Guard only the top-level call in Svelte's browser initializer. Keeping the
 * import static preserves ordering and synchronous setup in the browser.
 */
export const pluginGuardSvelteDomInit = (): Plugin => ({
  name: "svebcomponents:guard-svelte-dom-init",

  transform(code, id) {
    if (
      !id
        .replaceAll("\\", "/")
        .endsWith("/svelte/src/internal/init-operations.js")
    ) {
      return null;
    }
    const init = this.parse(code).body.find(
      (statement) =>
        statement.type === "ExpressionStatement" &&
        statement.expression.type === "CallExpression" &&
        statement.expression.callee.type === "Identifier" &&
        statement.expression.callee.name === "init_operations" &&
        statement.expression.arguments.length === 0,
    );
    if (!init) return null;
    const output = new MagicString(code);
    output.appendLeft(init.start, 'if (typeof window !== "undefined") ');
    return {
      code: output.toString(),
      map: output.generateMap({ source: id, includeContent: true }),
    };
  },
});

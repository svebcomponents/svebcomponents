import type { Plugin, ResolveIdResult } from "rolldown";

const pluginName = "svebcomponents:override-svelte-ssr-slot-implementation";
const VIRTUAL_MODULE_ID =
  "svebcomponents:override-svelte-ssr-slot-implementation-virtual-module";
const RESOLVED_VIRTUAL_MODULE_ID = "\0" + VIRTUAL_MODULE_ID;
const SVELTE_INTERNAL_SERVER = "svelte/internal/server";

// Svelte 6 TODO: remove this plugin once slots are no longer transformed
export function pluginOverrideSvelteSsrSlotImplementation(): Plugin {
  return {
    name: pluginName,

    /**
     * Intercept attempts to resolve svelte/internal/server
     */
    resolveId: {
      // Intercept before tsdown externalizes the package's Svelte peer.
      order: "pre",
      handler(source, importer): ResolveIdResult {
        // only intercept actual attempts to resolve 'svelte/internal/server'
        if (source !== SVELTE_INTERNAL_SERVER) return null;
        // base case: if the virtual module tries to import itself, return null to resolve the actual import
        if (importer === RESOLVED_VIRTUAL_MODULE_ID) return null;

        return RESOLVED_VIRTUAL_MODULE_ID;
      },
    },

    load(id): string | null {
      if (id === RESOLVED_VIRTUAL_MODULE_ID) {
        return `
// --- virtual module: ${VIRTUAL_MODULE_ID} ---
// import & reexport everything from the original module.
export * from 'svelte/internal/server';
// use 'attr' from svelte internal server, because we depend on internal anyways & it has escaping built-in
import { attr } from 'svelte/internal/server';

/**
 * override the original slot function for usage with '@svebcomponents/ssr'.
 * this is necessary since '<slot>' elements are still transpiled to 'slot()' calls in svelte 5.
 * once they are no longer transformed (presumably in svelte 6), this function override should be removed.
 * @param {Payload} payload
 * @param {Record<string, any>} _props
 * @param {string} name
 * @param {Record<string, unknown>} slot_props
 * @param {null | (() => void)} fallback_fn
 * @returns {void}
 */
function slot(payload, _props, name, slot_props, fallback_fn) {
  // default slots have no name in web component land
  if (name === "default") name = null;
  let attrs = attr('name', name);
  // Attribute names can come from a spread. Svelte's attr() escapes
  // values but expects the compiler to have validated names already.
  for (const key of Object.keys(slot_props)) {
    if (!key || /[\\s"'<>=/\\x00-\\x1f\\x7f]/.test(key) ||
        /^on/i.test(key) || key.toLowerCase() === 'name') continue;
    const val = slot_props[key];
    if (typeof val === 'function') continue;
    attrs += attr(key, val, typeof val === 'boolean');
  }
  // Older Svelte 5 payloads expose a string buffer. Current renderers
  // use push(), including for async rendering.
  const append = (html) => {
    if (typeof payload.push === 'function') payload.push(html);
    else payload.out += html;
  };
  append(\`<slot\${attrs}>\`);
  fallback_fn?.();
  append('</slot>');
}

// Override 'slot()' from 'svelte/internal/server' with our implementation
export { slot };

// --- End of virtual module ${VIRTUAL_MODULE_ID} ---
        `;
      }
      return null; // Let Rollup load other modules normally
    },
  };
}

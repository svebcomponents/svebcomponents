import { expect, test, describe, beforeEach, vi } from "vitest";

import "./installShim.js";
import { ElementRendererRegistry } from "./rendererRegistry.js";
import { SvelteCustomElementRenderer } from "./svelteCustomElementRenderer.js";
import { ElementRenderer } from "@lit-labs/ssr/lib/element-renderer.js";
import type { ThunkedRenderResult } from "@lit-labs/ssr/lib/render-result.js";
import {
  AsyncRendererError,
  renderCustomElement,
  renderCustomElementSync,
} from "./renderCustomElement.js";

import { render } from "svelte/server";

vi.mock("svelte/server", () => ({
  render: vi.fn(),
}));

const mockRender = vi.mocked(render);

/**
 * Registers a custom element + renderer pair under a fresh tag name, so each
 * test is independent of the process-global custom element registry.
 */
let tagCounter = 0;
const registerElement = (options: { prepare?: () => void | Promise<void> }) => {
  const tagName = `test-element-${++tagCounter}`;

  // extends the shim's HTMLElement, as svelte's generated custom element
  // class does: the renderer stores host attributes on the element itself
  class ClientElement extends globalThis.HTMLElement {
    attributeChangedCallback = vi.fn();
    $$d: Record<string, unknown> = {};
    $$p_d: Record<string, never> = {};
  }

  class Renderer extends SvelteCustomElementRenderer {
    constructor(tag: string) {
      super(() => ({}), ClientElement, tag, undefined, options.prepare);
    }
  }

  // the shim's registry needs a real constructor to hand back to lookups
  class HostElement extends globalThis.HTMLElement {}
  customElements.define(tagName, HostElement);
  ElementRendererRegistry.set(tagName, Renderer);

  return tagName;
};

describe("renderCustomElement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRender.mockReturnValue({
      head: "",
      body: "<p>hello</p>",
    } as unknown as ReturnType<typeof render>);
  });

  test("wraps shadow output in a declarative shadow root template", () => {
    const tagName = registerElement({});

    const { shadowTemplate } = renderCustomElementSync(tagName, {});

    expect(shadowTemplate).toBe(
      '<template shadowrootmode="open"><p>hello</p></template>',
    );
  });

  test("keeps raw HTML setters and inline handlers off the host", () => {
    const { attributes } = renderCustomElementSync(registerElement({}), {
      onclick: "omit",
      innerHTML: "omit",
      on: "present",
      "data-label": "kept",
    });
    expect(attributes).toEqual({ on: "present", "data-label": "kept" });
  });

  test("routes string props with kebab-case names to attributes", () => {
    const tagName = registerElement({});

    const { attributes } = renderCustomElementSync(tagName, {
      "data-label": "hi",
    });

    expect(attributes).toEqual({ "data-label": "hi" });
  });

  test("routes non-string and camelCase props to properties", () => {
    const tagName = registerElement({});

    const { attributes } = renderCustomElementSync(tagName, {
      count: 5,
      userName: "ada",
    });

    // properties do not reflect to attributes without a prop definition
    expect(attributes).toEqual({});
    expect(mockRender).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        props: expect.objectContaining({ count: 5, userName: "ada" }),
      }),
    );
  });

  test("does not forward host wrapper plumbing props to the element", () => {
    const tagName = registerElement({});

    renderCustomElementSync(tagName, {
      _tagName: "should-not-leak",
      children: "should-not-leak",
      real: 1,
    });

    const renderOptions = mockRender.mock.calls[0]?.[1] as
      { props?: Record<string, unknown> } | undefined;
    expect(renderOptions?.props).toEqual({ real: 1 });
  });

  test("drops prototype-confusing prop names instead of assigning them", () => {
    // a plain assignment with an own "__proto__" key would swap the
    // [[Prototype]] of the renderer's props object rather than set a prop
    const tagName = registerElement({});

    renderCustomElementSync(tagName, {
      ["__proto__"]: { injected: true },
      constructor: "forged",
      prototype: "forged",
      real: 1,
    });

    const renderOptions = mockRender.mock.calls[0]?.[1] as
      { props?: Record<string, unknown> } | undefined;
    expect(renderOptions?.props).toEqual({ real: 1 });
  });

  test("rejects an invalid custom element tag name", () => {
    expect(() => renderCustomElementSync("notcustom", {})).toThrow(
      /Invalid custom element tag name/,
    );
  });

  test("reports an unregistered element rather than rendering nothing", () => {
    class Unregistered extends globalThis.HTMLElement {}
    customElements.define("unregistered-element", Unregistered);

    expect(() => renderCustomElementSync("unregistered-element", {})).toThrow(
      /renderer for unregistered-element not found/i,
    );
  });

  test("throws from the sync path when the renderer is asynchronous", () => {
    const tagName = registerElement({
      prepare: () => Promise.resolve(),
    });

    // an async SsrPrepare hook makes the shadow stream yield a promise, which
    // the synchronous collector cannot consume. It is reported as a typed
    // error so a non-awaiting host can fall back to client-only rendering
    // without swallowing genuine render failures.
    expect(() => renderCustomElementSync(tagName, {})).toThrow(
      AsyncRendererError,
    );
  });

  test("observes a rejected preparation even after sync rendering has fallen back", async () => {
    const reason = new Error("preparation failed");
    const tagName = registerElement({ prepare: () => Promise.reject(reason) });
    expect(() => renderCustomElementSync(tagName, {})).toThrow(
      AsyncRendererError,
    );
    // Allow unhandled rejections to reach Vitest before this test finishes.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(renderCustomElement(tagName, {})).rejects.toBe(reason);
  });

  test("does not mistake component failures for async work", () => {
    const reason = new Error("Promises not supported by this data store");
    const tagName = registerElement({
      prepare: () => {
        throw reason;
      },
    });
    expect(() => renderCustomElementSync(tagName, {})).toThrow(reason);
  });

  test("uses only one render path per request with Svelte's lazy output", async () => {
    const tagName = registerElement({});
    const sync = vi.fn(() => {
      throw new Error("await_invalid\nEncountered asynchronous work");
    });
    const runAsync = vi.fn(
      (resolve: (value: { head: string; body: string }) => void) =>
        resolve({ head: "", body: "async output" }),
    );
    mockRender.mockReturnValue({
      get head() {
        return sync();
      },
      then: runAsync,
    } as unknown as ReturnType<typeof render>);

    expect((await renderCustomElement(tagName, {})).shadowContent).toBe(
      "async output",
    );
    expect(sync).not.toHaveBeenCalled();
    expect(runAsync).toHaveBeenCalledOnce();

    expect(() => renderCustomElementSync(tagName, {})).toThrow(
      AsyncRendererError,
    );
    await Promise.resolve();
    expect(sync).toHaveBeenCalledOnce();
    expect(runAsync).toHaveBeenCalledOnce();
  });

  test("awaits an asynchronous renderer on the async path", async () => {
    const tagName = registerElement({
      prepare: () => Promise.resolve(),
    });

    const { shadowTemplate } = await renderCustomElement(tagName, {});

    expect(shadowTemplate).toBe(
      '<template shadowrootmode="open"><p>hello</p></template>',
    );
  });

  test("accepts a synchronous renderer on the async path too", async () => {
    const tagName = registerElement({});

    const { shadowTemplate } = await renderCustomElement(tagName, {});

    expect(shadowTemplate).toBe(
      '<template shadowrootmode="open"><p>hello</p></template>',
    );
  });
});

describe("renderer agnosticism", () => {
  test("drives a plain Lit ElementRenderer with no svelte involvement", () => {
    // Deliberately not a SvelteCustomElementRenderer: this module must be
    // usable with any renderer conforming to Lit's ElementRenderer contract,
    // which is what makes a svebcomponents-built element renderable by other
    // SSR pipelines — and other elements renderable by this one.
    class PlainRenderer extends ElementRenderer {
      override element = new globalThis.HTMLElement();

      override setAttribute(name: string, value: string) {
        this.element.setAttribute(name, value);
      }

      override renderShadow(): ThunkedRenderResult {
        return ["<p>plain</p>"];
      }
    }

    class PlainElement extends globalThis.HTMLElement {}
    customElements.define("plain-element", PlainElement);
    ElementRendererRegistry.set("plain-element", PlainRenderer);

    const rendered = renderCustomElementSync("plain-element", {
      "data-label": "hi",
    });

    expect(rendered.attributes).toEqual({ "data-label": "hi" });
    expect(rendered.shadowTemplate).toBe(
      '<template shadowrootmode="open"><p>plain</p></template>',
    );
  });

  test("matches renderers by tag and host attributes without re-reading getters", () => {
    class MatchElement extends globalThis.HTMLElement {}
    class MatchRenderer extends ElementRenderer {
      static override matchesClass(
        ctor: typeof HTMLElement,
        tag: string,
        attrs: Map<string, string>,
      ) {
        return (
          ctor === MatchElement &&
          tag === "match-element" &&
          attrs.get("data-mode") === "full"
        );
      }
      override renderShadow() {
        return ["matched"];
      }
    }
    customElements.define("match-element", MatchElement);
    ElementRendererRegistry.use(MatchRenderer);
    const readMode = vi.fn(() => "full");
    const { shadowContent } = renderCustomElementSync("match-element", {
      get "data-mode"() {
        return readMode();
      },
    });
    expect(shadowContent).toBe("matched");
    expect(readMode).toHaveBeenCalledOnce();
    expect(() => renderCustomElementSync("match-element", {})).toThrow(
      /renderer for match-element not found/i,
    );
  });

  test("contributes no attributes for a renderer that has no element", () => {
    // Lit's own FallbackRenderer emulates its element rather than
    // instantiating one; such a renderer simply has no host attributes, which
    // matches how lit's integrations treat it
    class ElementlessRenderer extends ElementRenderer {
      override renderShadow(): ThunkedRenderResult {
        return ["<p>elementless</p>"];
      }
    }

    class BareElement extends globalThis.HTMLElement {}
    customElements.define("bare-element", BareElement);
    ElementRendererRegistry.set("bare-element", ElementlessRenderer);

    const rendered = renderCustomElementSync("bare-element", { title: "x" });

    expect(rendered.attributes).toEqual({});
    expect(rendered.shadowTemplate).toContain("<p>elementless</p>");
  });
});

import { expect, test, describe, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import "@svebcomponents/ssr";
import { ElementRendererRegistry } from "@svebcomponents/ssr";
import { SvelteCustomElementRenderer } from "@svebcomponents/ssr";

import { CustomElement } from "./CustomElement.js";
import { jsx, jsxs } from "../jsx-runtime.js";
import { jsxDEV } from "../jsx-dev-runtime.js";

/**
 * A minimal stand-in for a svelte-compiled server component. Svelte's
 * `render()` calls the component with its renderer, so a plain function that
 * pushes markup exercises the real server renderer without compiling a
 * component or mocking `svelte/server` — which would not apply here anyway,
 * since `@svebcomponents/ssr` is consumed as a built dependency.
 */
const serverComponent = (renderer: { push(value: string): void }) => {
  renderer.push("<p>hello</p>");
};

let tagCounter = 0;
const registerElement = (options: {
  prepare?: () => void | Promise<void>;
  hydratable?: boolean;
}) => {
  const tagName = `test-element-${++tagCounter}`;

  // extends the shim's HTMLElement, as svelte's generated custom element
  // class does: the renderer keeps host attributes on the element itself
  class ClientElement extends globalThis.HTMLElement {
    attributeChangedCallback = vi.fn();
    $$d: Record<string, unknown> = {};
    $$p_d: Record<string, never> = {};
    $$c = {} as never;
  }

  class Renderer extends SvelteCustomElementRenderer {
    constructor(tag: string) {
      super(
        serverComponent as never,
        ClientElement as never,
        tag,
        options.hydratable ? (serverComponent as never) : undefined,
        options.prepare,
      );
    }
  }

  class HostElement extends globalThis.HTMLElement {}
  customElements.define(tagName, HostElement);
  ElementRendererRegistry.set(tagName, Renderer as never);

  return tagName;
};

describe("CustomElement", () => {
  test("keeps React refs out of preparation and hydration data", () => {
    const prepare = vi.fn();
    const tag = registerElement({ prepare, hydratable: true });
    const props = { ref: { current: "private" }, data: { id: 1 } };
    for (const element of [
      createElement(CustomElement, { tag, ...props }),
      jsx(tag as never, props),
    ]) {
      const html = renderToStaticMarkup(element);
      expect(prepare).toHaveBeenLastCalledWith(
        expect.objectContaining({ props: { data: props.data } }),
      );
      expect(html).toContain(
        'data-svebcomponents-ssr-props>{"data":{"id":1}}</script>',
      );
      expect(html).not.toContain("private");
    }
  });

  test("emits the shadow template as the element's first child", () => {
    const tag = registerElement({});

    const html = renderToStaticMarkup(
      createElement(CustomElement, { tag }, createElement("span", null, "kid")),
    );

    // svelte's server renderer brackets component output in block anchors,
    // so the shadow content is matched rather than compared exactly
    expect(html).toContain(`<${tag}><template shadowrootmode="open">`);
    expect(html).toContain("<p>hello</p>");
    expect(html).toContain(`</template><span>kid</span></${tag}>`);
  });

  test("renders light-dom children alongside the shadow template", () => {
    const tag = registerElement({});

    const html = renderToStaticMarkup(
      createElement(CustomElement, { tag }, createElement("p", { id: "a" })),
    );

    // React refuses raw HTML and children on the same element; putting
    // dangerouslySetInnerHTML on the <template> instead is what makes this work
    expect(html).toContain('</template><p id="a">');
  });

  test("emits incoming props alongside the renderer's attributes", () => {
    const tag = registerElement({});

    const html = renderToStaticMarkup(
      createElement(CustomElement, { tag, title: "hi", count: 5 }),
    );

    expect(html).toContain('title="hi"');
    // a non-kebab/non-string prop has no renderer attribute, but React still
    // serializes it — the client tree carries it too, so hydration matches
    expect(html).toContain('count="5"');
  });

  test("does not restore inline handlers when merging renderer attributes with React props", () => {
    const tag = registerElement({});
    const html = renderToStaticMarkup(
      createElement(CustomElement, {
        tag,
        onfocus: "omit",
        ONLOAD: "omit",
        "data-label": "kept",
      }),
    );
    expect(html).not.toContain("omit");
    expect(html).toContain('data-label="kept"');
  });

  test("degrades to a bare element for an asynchronous renderer", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const tag = registerElement({ prepare: () => Promise.resolve() });

    const html = renderToStaticMarkup(
      createElement(CustomElement, { tag, title: "hi" }),
    );

    expect(html).toBe(`<${tag} title="hi"></${tag}>`);
    expect(html).not.toContain("<template");
    expect(
      warn.mock.calls.some(([m]) =>
        String(m).includes("renders asynchronously"),
      ),
    ).toBe(true);
    warn.mockRestore();
  });

  test("propagates a genuine render failure", () => {
    class Unregistered extends globalThis.HTMLElement {}
    customElements.define("unregistered-react-element", Unregistered);

    expect(() =>
      renderToStaticMarkup(
        createElement(CustomElement, { tag: "unregistered-react-element" }),
      ),
    ).toThrow(/not found/i);
  });
});

describe("jsx runtime interception", () => {
  test("routes a custom element tag through CustomElement", () => {
    const tag = registerElement({});

    const html = renderToStaticMarkup(jsx(tag as never, { title: "hi" }));

    expect(html).toContain('<template shadowrootmode="open">');
    expect(html).toContain('title="hi"');
  });

  test("keeps a tag attribute distinct from the host tag in both JSX modes", () => {
    const tag = registerElement({});
    const props = { tag: "label", children: ["one", "two"] };
    const production = jsxs(tag as never, props, "item");
    const development = jsxDEV(tag as never, props, "item", true);
    for (const element of [production, development]) {
      expect(element.key).toBe("item");
      const html = renderToStaticMarkup(element);
      expect(html).toContain(`<${tag} tag="label">`);
      expect(html).toContain(`</template>onetwo</${tag}>`);
    }
  });

  test("honors a key supplied through a JSX spread", () => {
    const tag = registerElement({});
    const element = jsx(
      tag as never,
      { key: "from-spread", tag: "tag" },
      "first",
    );
    expect(element.key).toBe("from-spread");
    expect(renderToStaticMarkup(element)).not.toContain("key=");
  });

  test("leaves plain html elements to react", () => {
    const html = renderToStaticMarkup(
      jsx("div", { children: jsx("span", { children: "hi" }) }),
    );

    expect(html).toBe("<div><span>hi</span></div>");
  });

  test("leaves reserved svg/mathml names to react", () => {
    const html = renderToStaticMarkup(jsx("font-face" as never, {}));

    expect(html).toBe("<font-face></font-face>");
  });

  test("leaves component references to react", () => {
    const Component = () => createElement("em", null, "component");

    const html = renderToStaticMarkup(jsx(Component, {}));

    expect(html).toBe("<em>component</em>");
  });
});

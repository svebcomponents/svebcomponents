import { expect, test, describe, vi } from "vitest";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";

import "@svebcomponents/ssr";
import { ElementRendererRegistry } from "@svebcomponents/ssr";
import { SvelteCustomElementRenderer } from "@svebcomponents/ssr";

import { jsx, jsxs } from "../jsx-runtime.react-server.js";
import { jsxDEV } from "../jsx-dev-runtime.react-server.js";
import { CustomElement } from "./AsyncCustomElement.js";

/**
 * A minimal stand-in for a svelte-compiled server component. `prepare` mimics
 * an async `SsrPrepare` hook — the case the sync wrapper cannot handle and
 * this one exists to cover.
 */
const serverComponent = (renderer: { push(value: string): void }) => {
  renderer.push("<p>hello</p>");
};

let tagCounter = 0;
const registerElement = (options: {
  prepare?: () => void | Promise<void>;
  hydratable?: boolean;
}) => {
  const tagName = `test-async-element-${++tagCounter}`;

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

describe("CustomElement (RSC)", () => {
  test("keeps React refs out of preparation, hydration and the RSC payload", async () => {
    const prepare = vi.fn(() => Promise.resolve());
    const tag = registerElement({ prepare, hydratable: true });
    const data = { id: 1 };
    const element = await CustomElement({
      tag,
      ref: { current: "private" },
      data,
    });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ props: { data } }),
    );
    expect(element.props).toMatchObject({ props: { data } });
    expect(element.props).not.toHaveProperty("props.ref");
    const html = renderToStaticMarkup(element);
    expect(html).toContain(
      'data-svebcomponents-ssr-props>{"data":{"id":1}}</script>',
    );
    expect(html).not.toContain("private");
  });

  test("emits the shadow template as the element's first child", async () => {
    const tag = registerElement({});

    const element = await CustomElement({
      tag,
      children: createElement("span", null, "kid"),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toContain(`<${tag}><template shadowrootmode="open">`);
    expect(html).toContain("<p>hello</p>");
    expect(html).toContain(`</template><span>kid</span></${tag}>`);
  });

  test("server-renders an element with an asynchronous SsrPrepare hook", async () => {
    const tag = registerElement({ prepare: () => Promise.resolve() });

    const element = await CustomElement({ tag, title: "hi" });
    const html = renderToStaticMarkup(element);

    // unlike the sync wrapper, this does not degrade: the shadow content is
    // present because the RSC entry point can await the renderer
    expect(html).toContain('<template shadowrootmode="open">');
    expect(html).toContain("<p>hello</p>");
    expect(html).toContain('title="hi"');
  });

  test("emits incoming props alongside the renderer's attributes", async () => {
    const tag = registerElement({});

    const element = await CustomElement({ tag, title: "hi", count: 5 });
    const html = renderToStaticMarkup(element);

    expect(html).toContain('title="hi"');
    expect(html).toContain('count="5"');
  });

  test("propagates a genuine render failure", async () => {
    class Unregistered extends globalThis.HTMLElement {}
    customElements.define("unregistered-rsc-element", Unregistered);

    await expect(
      CustomElement({ tag: "unregistered-rsc-element" }),
    ).rejects.toThrow(/not found/i);
  });
});

test("the automatic server runtimes await preparation and preserve keyed light DOM", async () => {
  const prepare = vi.fn(() => Promise.resolve());
  const tag = registerElement({ prepare });
  const children = [jsx("span", { children: "first" }, "one"), "second"];
  const props = { tag: "label", children };
  const elements = [
    jsx(tag as never, { ...props, children: children[0] }, "single"),
    jsxs(tag as never, props, "multiple"),
    jsxDEV(tag as never, props, "dev", true),
  ];
  expect(elements.map((element) => element.key)).toEqual([
    "single",
    "multiple",
    "dev",
  ]);
  for (const element of elements) {
    const html = await new Response(
      await renderToReadableStream(element),
    ).text();
    expect(html).toContain(
      `<${tag} tag="label"><template shadowrootmode="open">`,
    );
    expect(html).toContain("<p>hello</p>");
    const tail = element.key === "single" ? "" : "second";
    expect(html).toContain(`</template><span>first</span>${tail}</${tag}>`);
  }
  expect(prepare).toHaveBeenCalledTimes(3);
});

import { expect, test, describe } from "vitest";
import vitePluginSvebcomponentsSsr from "./vitePluginSvebcomponentsSsr";
import type { Plugin, ResolvedConfig } from "vite";
import { compile, parse } from "svelte/compiler";

type TransformFn = (
  code: string,
  id: string,
) => Promise<{ code: string } | null> | ({ code: string } | null);

/**
 * The plugin's `transform` hook is defined as a plain async function (not an
 * object hook), so we can invoke it directly. It does not rely on `this`.
 */
const getTransform = (plugin: Plugin): TransformFn =>
  plugin.transform as unknown as TransformFn;

/** a fake resolved vite config carrying vite-plugin-svelte's plugin api */
const fakeConfigWithSvelteAsync = (async: boolean): ResolvedConfig =>
  ({
    plugins: [
      { name: "vite-plugin-svelte" },
      {
        name: "vite-plugin-svelte:config",
        api: { options: { compilerOptions: { experimental: { async } } } },
      },
    ],
  }) as unknown as ResolvedConfig;

const transform = async (
  code: string,
  id = "Test.svelte",
  plugin = vitePluginSvebcomponentsSsr(),
  config?: ResolvedConfig,
) => {
  if (config) {
    (plugin.configResolved as unknown as (c: ResolvedConfig) => void)(config);
  }
  const result = await getTransform(plugin)(code, id);
  return result?.code ?? null;
};

describe("vitePluginSvebcomponentsSsr", () => {
  test("returns plugin with correct name", () => {
    const plugin = vitePluginSvebcomponentsSsr();
    expect(plugin.name).toBe("vite-plugin-svelte-webcomponent-wrapper");
  });

  test("adds itself to ssr.noExternal via the config hook", () => {
    const plugin = vitePluginSvebcomponentsSsr();
    const configHook = plugin.config as unknown as (
      config: unknown,
      env: unknown,
    ) => { ssr?: { noExternal?: unknown[] } };
    const result = configHook({}, { command: "build", mode: "production" });
    expect(result.ssr?.noExternal).toEqual(["@svebcomponents/ssr"]);
  });

  test("merges consumer-provided noExternal packages alongside itself", () => {
    const plugin = vitePluginSvebcomponentsSsr({
      noExternal: ["@svebcomponents/atproto.comments"],
    });
    const configHook = plugin.config as unknown as (
      config: unknown,
      env: unknown,
    ) => { ssr?: { noExternal?: unknown[] } };
    const result = configHook({}, { command: "build", mode: "production" });
    expect(result.ssr?.noExternal).toEqual([
      "@svebcomponents/ssr",
      "@svebcomponents/atproto.comments",
    ]);
  });

  test("ignores non-svelte files", async () => {
    const plugin = vitePluginSvebcomponentsSsr();
    const result = await getTransform(plugin)(
      "<my-widget></my-widget>",
      "Test.ts",
    );
    expect(result).toBeNull();
  });

  test("transforms a normal custom element and keeps _tagName", async () => {
    const output = await transform(`<my-widget count={5}>hi</my-widget>`);

    expect(output).not.toBeNull();
    // opening tag renamed
    expect(output).toContain("<CustomElementWrapper");
    // _tagName prop preserved
    expect(output).toContain(`_tagName="my-widget"`);
    // closing tag rewritten
    expect(output).toContain("</CustomElementWrapper>");
    // original prop preserved
    expect(output).toContain("count={5}");
    // wrapper import added
    expect(output).toContain(
      "import CustomElementWrapper from '@svebcomponents/ssr/wrapper-component'",
    );
    // no dangling original tag names
    expect(output).not.toContain("<my-widget");
    expect(output).not.toContain("</my-widget>");
  });

  test("transforms a self-closing custom element and keeps _tagName", async () => {
    const output = await transform(`<my-widget count={5} />`);

    expect(output).not.toBeNull();
    expect(output).toContain("<CustomElementWrapper");
    // the critical assertion: _tagName must not be lost
    expect(output).toContain(`_tagName="my-widget"`);
    expect(output).toContain("count={5}");
    // self-closing stays self-closing, no bogus closing tag introduced
    expect(output).toContain("/>");
    expect(output).not.toContain("</CustomElementWrapper>");
    // no corruption of surrounding characters (would show up as a stray tag)
    expect(output).not.toContain("<my-widget");
  });

  test("self-closing sibling does not corrupt an earlier same-tag element", async () => {
    const output = await transform(`<my-el></my-el><my-el />`);

    expect(output).not.toBeNull();
    // first element: full open + close rewrite
    // second element: self-closing, _tagName kept
    // both opening tags renamed
    const openWrappers = output!.match(/<CustomElementWrapper/g) ?? [];
    expect(openWrappers).toHaveLength(2);
    // exactly one closing tag (from the first, non-self-closing element)
    const closeWrappers = output!.match(/<\/CustomElementWrapper>/g) ?? [];
    expect(closeWrappers).toHaveLength(1);
    // both elements carry the _tagName prop
    const tagNameProps = output!.match(/_tagName="my-el"/g) ?? [];
    expect(tagNameProps).toHaveLength(2);
    // the first element's closing tag must not have been clobbered into garbage
    expect(output).not.toContain("</my-el>");
    expect(output).not.toContain("<my-el");
  });

  test("nested same-tag elements map their closing tags correctly", async () => {
    const output = await transform(`<my-box><my-box>inner</my-box></my-box>`);

    expect(output).not.toBeNull();
    const openWrappers = output!.match(/<CustomElementWrapper/g) ?? [];
    expect(openWrappers).toHaveLength(2);
    const closeWrappers = output!.match(/<\/CustomElementWrapper>/g) ?? [];
    expect(closeWrappers).toHaveLength(2);
    const tagNameProps = output!.match(/_tagName="my-box"/g) ?? [];
    expect(tagNameProps).toHaveLength(2);
    // no original tag names left behind
    expect(output).not.toContain("<my-box");
    expect(output).not.toContain("</my-box>");
    expect(output).toContain("inner");
  });

  test("leaves non-custom (plain) elements untouched", async () => {
    const output = await transform(`<div class="a"><span>hi</span></div>`);

    // nothing to transform => plugin returns null (no changes)
    expect(output).toBeNull();
  });

  test("does not wrap <font-face> nested inside <svg>", async () => {
    const output = await transform(`<svg><font-face></font-face></svg>`);

    // Nothing to wrap, so the transform should be a no-op.
    expect(output).toBeNull();
  });

  test("does not wrap other spec-reserved SVG/MathML names", async () => {
    const output = await transform(
      [
        "<svg>",
        "<font-face-src></font-face-src>",
        "<font-face-uri></font-face-uri>",
        "<font-face-format></font-face-format>",
        "<font-face-name></font-face-name>",
        "<missing-glyph></missing-glyph>",
        "</svg>",
        "<annotation-xml></annotation-xml>",
        "<color-profile></color-profile>",
      ].join(""),
    );

    expect(output).toBeNull();
  });

  test("still wraps a real custom element that is a sibling of a reserved SVG name", async () => {
    const output = await transform(
      `<svg><font-face></font-face></svg><my-element></my-element>`,
    );

    expect(output).not.toBeNull();
    expect(output).toContain("CustomElementWrapper");
    expect(output).toContain('_tagName="my-element"');
    // The reserved name must not have been touched.
    expect(output).toContain("<font-face></font-face>");
  });
});

describe("wrapper import injection", () => {
  test("injects the import after a generics attribute containing a `>`", async () => {
    // regression: the injection point used to be found by scanning for the
    // first `>` after `<script`, which lands inside a generics attribute whose
    // value contains one — corrupting the attribute so the file no longer parses
    const output = await transform(
      `<script lang="ts" generics="TData = DefaultDataPoint<'radar'>, TLabel = unknown">
  let { data }: { data: TData } = $props();
</script>
<my-widget>{data}</my-widget>`,
    );

    expect(output).not.toBeNull();
    expect(output).toContain(
      `generics="TData = DefaultDataPoint<'radar'>, TLabel = unknown"`,
    );
    expect(output).toContain("import CustomElementWrapper from");
    // the transformed component must still parse
    expect(() => parse(output!, { modern: true })).not.toThrow();
  });

  test("injects the import after a multiline script tag with generics", async () => {
    const output = await transform(
      `<script
  lang="ts"
  generics="TData = DefaultDataPoint<'doughnut'>"
>
  let { data }: { data: TData } = $props();
</script>
<my-widget>{data}</my-widget>`,
    );

    expect(output).not.toBeNull();
    expect(output).toContain(`generics="TData = DefaultDataPoint<'doughnut'>"`);
    expect(() => parse(output!, { modern: true })).not.toThrow();
  });
});

describe("vitePluginSvebcomponentsSsr - slot attribute transform", () => {
  test("transforms a plain slot attribute into the spread form", async () => {
    const output = await transform(
      `<my-widget><p slot="test">hi</p></my-widget>`,
    );

    expect(output).not.toBeNull();
    expect(output).toContain(`{...{slot: "test"}}`);
  });

  test("safely escapes a slot name containing a single quote", async () => {
    const output = await transform(
      `<my-widget><p slot="it's">hi</p></my-widget>`,
    );

    expect(output).not.toBeNull();
    // JSON.stringify escapes the single quote safely (no manual quoting injection)
    expect(output).toContain(`{...{slot: ${JSON.stringify("it's")}}}`);
  });
});

describe("async wrapper selection", () => {
  const source = `<my-widget>hi</my-widget>`;
  const SYNC_IMPORT = "from '@svebcomponents/ssr/wrapper-component'";
  const ASYNC_IMPORT = "from '@svebcomponents/ssr/async-wrapper-component'";

  test("defaults to the sync wrapper without any config", async () => {
    const output = await transform(source);
    expect(output).toContain(SYNC_IMPORT);
  });

  test("uses the async wrapper when async: true is passed", async () => {
    const output = await transform(
      source,
      "Test.svelte",
      vitePluginSvebcomponentsSsr({ async: true }),
    );
    expect(output).toContain(ASYNC_IMPORT);
  });

  test("auto-detects experimental.async from vite-plugin-svelte", async () => {
    const output = await transform(
      source,
      "Test.svelte",
      vitePluginSvebcomponentsSsr(),
      fakeConfigWithSvelteAsync(true),
    );
    expect(output).toContain(ASYNC_IMPORT);
  });

  test("auto-detection respects experimental.async: false", async () => {
    const output = await transform(
      source,
      "Test.svelte",
      vitePluginSvebcomponentsSsr(),
      fakeConfigWithSvelteAsync(false),
    );
    expect(output).toContain(SYNC_IMPORT);
  });

  test("an explicit async: false overrides a detected true", async () => {
    const output = await transform(
      source,
      "Test.svelte",
      vitePluginSvebcomponentsSsr({ async: false }),
      fakeConfigWithSvelteAsync(true),
    );
    expect(output).toContain(SYNC_IMPORT);
  });
});

describe("source boundaries", () => {
  test("does not mistake quoted text for a closing tag", async () => {
    const out = await transform('<my-el title="</my-el>"/><my-el>hi</my-el  >');
    expect(out).toContain('title="</my-el>"');
    expect(out).toContain("hi</CustomElementWrapper  >");
  });

  test("preserves host bindings, the module script language and the static tag after a spread", async () => {
    const out = await transform(
      '<script lang="ts" module>const CustomElementWrapper = {};</script><my-el {...CustomElementWrapper}/>',
    );
    expect(out).toContain('<script lang="ts">');
    expect(out).toContain("import CustomElementWrapper1 from");
    expect(out).toContain(
      '<CustomElementWrapper1 {...CustomElementWrapper} _tagName="my-el"/>',
    );
    compile(out!, {});
  });

  test("preserves dynamic, mixed, shorthand and empty native slots", async () => {
    const out = await transform(`<script>let slot = "a", n = 2;</script>
      <my-el><i slot={n + 1}></i><i slot="row-&amp;{n}-{slot}"></i><b {slot}></b><b slot></b></my-el>`);
    expect(out).toContain("{...{slot: (n + 1)}}");
    expect(out).toContain('"" + "row-&" + ((n) ?? "") + "-" + ((slot) ?? "")');
    expect(out).toContain("{...{slot: slot}}");
    expect(out).toContain('{...{slot: ""}}');
    compile(out!, { generate: "server" });
    compile(out!, { generate: "client" });
  });

  test("transforms slot attributes nested deeper inside a custom element", async () => {
    const out = await transform(
      `<my-el><div><p slot="deep">hi</p></div></my-el>`,
    );
    expect(out).toContain(`<p {...{slot: "deep"}}>hi</p>`);
    compile(out!, { generate: "server" });
    compile(out!, { generate: "client" });
  });

  test("leaves slots owned by a Svelte component nested deeper inside a custom element intact", async () => {
    const child = '<Child><span slot="thing">hi</span></Child>';
    expect(await transform(`<my-el><div>${child}</div></my-el>`)).toContain(
      child,
    );
  });

  test("leaves slots owned by a nested Svelte component intact", async () => {
    const child = '<Child><span slot="thing">hi</span></Child>';
    expect(await transform(`<my-el>${child}</my-el>`)).toContain(child);
  });

  test("respects SVG namespaces and HTML inside foreignObject", async () => {
    const out = await transform(
      "<svg><other-path/><foreignObject><my-el/></foreignObject></svg>",
    );
    expect(out).toContain("<other-path/>");
    expect(out).toContain('_tagName="my-el"');
  });
});

test("keeps source offsets aligned after a byte order mark", async () => {
  const out = await transform(
    "\uFEFF<script>const n = 1;</script><x-test count={n}></x-test>",
  );
  expect(out).toContain(
    '<CustomElementWrapper _tagName="x-test" count={n}></CustomElementWrapper>',
  );
  compile(out!, {});
});

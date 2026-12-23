import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test, describe, afterAll, vi } from "vitest";
import type { Plugin } from "vite";

import vitePluginSvebcomponentsSsrAstro from "./vitePluginSvebcomponentsSsrAstro.js";
import svebcomponents, { WRAPPER_COMPONENT_NAME } from "../index.js";

/**
 * The plugin rewrites in `load`, so it reads from disk rather than receiving
 * source — these tests write real files.
 */
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sveb-astro-"));
afterAll(() => fs.rm(tmpDir, { recursive: true, force: true }));

let fileCounter = 0;
const loadRequest = async (plugin: Plugin, id: string) => {
  const handler = plugin.load;
  if (typeof handler !== "function") throw new Error("expected a load hook");
  return handler.call({} as never, id, {
    rawId: id,
    attributes: {},
    phase: "evaluation",
  });
};

const load = async (
  source: string,
  plugin: Plugin = vitePluginSvebcomponentsSsrAstro(),
  suffix = ".astro",
): Promise<string | null> => {
  const filename = path.join(tmpDir, `Component${++fileCounter}${suffix}`);
  await fs.writeFile(filename, source);

  const result = await loadRequest(plugin, filename);
  if (result === null || result === undefined) return null;
  return typeof result === "string" ? result : (result.code ?? null);
};

describe("vitePluginSvebcomponentsSsrAstro", () => {
  test("rewrites a custom element to the wrapper component", async () => {
    const out = await load(`<div><my-el count="5"></my-el></div>`);

    expect(out).toContain(`<${WRAPPER_COMPONENT_NAME} _tagName="my-el"`);
    expect(out).toContain(`</${WRAPPER_COMPONENT_NAME}>`);
    expect(out).not.toContain("<my-el");
  });

  test("rewrites a self-closing custom element", async () => {
    const out = await load(`<div><my-el count="5" /></div>`);

    expect(out).toContain(`<${WRAPPER_COMPONENT_NAME} _tagName="my-el"`);
    expect(out).not.toContain(`</${WRAPPER_COMPONENT_NAME}>`);
  });

  test("imports the wrapper into existing frontmatter", async () => {
    const out = await load(
      `---\nconst label = "hi";\n---\n<my-el title={label} />`,
    );

    expect(out).toContain(`import ${WRAPPER_COMPONENT_NAME} from`);
    expect(out).toContain(`const label = "hi";`);
    // the import must be inside the frontmatter fence, not in the template
    const fenceEnd = out?.lastIndexOf("---") ?? -1;
    expect(out?.indexOf(`import ${WRAPPER_COMPONENT_NAME}`)).toBeLessThan(
      fenceEnd,
    );
  });

  test("creates frontmatter when the component has none", async () => {
    const out = await load(`<my-el />`);

    expect(out?.startsWith("---\n")).toBe(true);
    expect(out).toContain(`import ${WRAPPER_COMPONENT_NAME} from`);
  });

  test("preserves attributes and expressions", async () => {
    const out = await load(
      `---\nconst t = 1;\n---\n<my-el title={t} count="5"><p>hi</p></my-el>`,
    );

    expect(out).toContain("title={t}");
    expect(out).toContain(`count="5"`);
    expect(out).toContain("<p>hi</p>");
  });

  test("sets the tag after the last spread, including Unicode and nested expressions", async () => {
    const out = await load(
      '🥁<my-el {...first} title="label" { ...{ text: "🍒", ...last } } other />',
    );
    expect(out).toContain(
      '{ ...{ text: "🍒", ...last } } _tagName="my-el" other />',
    );
  });

  test("rewrites nested custom elements", async () => {
    const out = await load(`<outer-el><inner-el /></outer-el>`);

    expect(out).toContain(`_tagName="outer-el"`);
    expect(out).toContain(`_tagName="inner-el"`);
  });

  test("rewrites sibling custom elements sharing a tag name", async () => {
    const out = await load(`<div><my-el>a</my-el><my-el>b</my-el></div>`);

    expect(out).not.toContain("</my-el>");
    expect(out).toContain(">a</");
    expect(out).toContain(">b</");
  });

  test("returns the source untouched when there are no custom elements", async () => {
    const source = `<div><span>hi</span></div>`;
    const out = await load(source);

    expect(out).toBe(source);
  });

  test("leaves astro components alone", async () => {
    // a capitalized tag is a component, not a custom element — astro's parser
    // classifies it as such, so no dash heuristic can confuse the two
    const source = `---\nimport Other from "./Other.astro";\n---\n<Other />`;
    const out = await load(source);

    expect(out).toBe(source);
  });

  test("honors an explicit tag allowlist", async () => {
    const out = await load(
      `<div><known-el /><other-el /></div>`,
      vitePluginSvebcomponentsSsrAstro({ tags: ["known-el"] }),
    );

    expect(out).toContain(`_tagName="known-el"`);
    expect(out).toContain("<other-el");
    expect(out).not.toContain(`_tagName="other-el"`);
  });

  test("ignores non-astro files", async () => {
    const out = await load(`<my-el />`, undefined, ".svelte");

    expect(out).toBeNull();
  });
});

test("uses source offsets after Unicode text and inside nested elements", async () => {
  const input =
    "---\nconst title = '東京';\n---\n😀<outer-el title={title}>Café<inner-el>🌍</inner-el></outer-el  >";
  const out = await load(input);
  expect(out).toContain(
    `😀<${WRAPPER_COMPONENT_NAME} _tagName="outer-el" title={title}>Café<${WRAPPER_COMPONENT_NAME} _tagName="inner-el">🌍</${WRAPPER_COMPONENT_NAME}></${WRAPPER_COMPONENT_NAME}  >`,
  );
});

test("preserves reserved names, SVG content and existing wrapper bindings", async () => {
  const svg = "<svg><font-face /><other-shape /></svg>";
  const out = await load(
    `---\nconst ${WRAPPER_COMPONENT_NAME} = 1;\n---\n${svg}<annotation-xml/><my-el/>`,
  );
  expect(out).toContain(svg + "<annotation-xml/>");
  expect(out).toContain(`import ${WRAPPER_COMPONENT_NAME}1 from`);
  expect(out).toContain(`<${WRAPPER_COMPONENT_NAME}1 _tagName="my-el"/>`);
});

test.each(["?raw", "?url", "?astro&type=style"])(
  "defers %s requests to Vite",
  async (query) => {
    expect(
      await loadRequest(
        vitePluginSvebcomponentsSsrAstro(),
        "/missing.astro" + query,
      ),
    ).toBeNull();
  },
);

test("Astro setup installs a pre-loader scoped to the integration's tags", async () => {
  const setup = svebcomponents({ tags: ["allowed-el"] }).hooks[
    "astro:config:setup"
  ];
  if (!setup) throw new Error("Missing Astro config setup");
  const updateConfig =
    vi.fn<(config: { vite: { plugins: Plugin[] } }) => void>();
  await setup({ updateConfig } as unknown as Parameters<typeof setup>[0]);
  expect(updateConfig).toHaveBeenCalledTimes(1);
  const plugins = updateConfig.mock.calls[0]?.[0].vite.plugins;
  expect(plugins).toHaveLength(1);
  const plugin = plugins?.[0];
  expect(plugin?.enforce).toBe("pre");
  const out = await load("<allowed-el /><other-el />", plugin);
  expect(out).toContain(`<${WRAPPER_COMPONENT_NAME} _tagName="allowed-el"`);
  expect(out).toContain("<other-el />");
});

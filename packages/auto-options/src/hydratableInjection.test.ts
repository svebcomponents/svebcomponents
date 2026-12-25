import { assert, expect, test } from "vitest";
import autoOptions from "./autoOptions";

const svelteId = "test.svelte";

const component = `<script lang="ts">
  let { title }: { title: string } = $props();
</script>

<h1>{title}</h1>
`;

const transform = (code: string) =>
  autoOptions({ hydratable: true }).transform(code, svelteId);

test("injects the hydratable extend and both imports", async () => {
  const result = await transform(component);
  assert(result);

  expect(result.code).toContain(
    'import { hydratable as __svebcomponentsHydratable } from "@svebcomponents/ssr/hydration";',
  );
  expect(result.code).toContain(
    'import __svebcomponentsHydrationHost from "@svebcomponents/ssr/hydration-host";',
  );
  expect(result.code).toContain(
    "extend: (ceClass) => __svebcomponentsHydratable(ceClass, __svebcomponentsHydrationHost)",
  );
  // the imports must land inside the instance script
  expect(result.code.indexOf("import { hydratable")).toBeGreaterThan(
    result.code.indexOf("<script"),
  );
  // props inference still works alongside the extend injection
  expect(result.code).toContain('title: {attribute: "title"');
});

test("injects extend into existing customElement options", async () => {
  const withOptions = `<svelte:options customElement={{ props: { title: { attribute: "title", reflect: false, type: "String" } } }} />
${component}`;
  const result = await transform(withOptions);
  assert(result);

  expect(result.code).toContain("extend: (ceClass) =>");
  // no second customElement attribute may be created
  expect(result.code.match(/customElement=\{\{/g)).toHaveLength(1);
});

test("injects extend after user options ending in a trailing comma", async () => {
  // regression: a trailing comma in the user's customElement object used to
  // produce `..., , extend` — a svelte parse error
  const withTrailingComma = `<svelte:options
  customElement={{
    props: {
      title: { attribute: "title", reflect: false, type: "String" },
    },
  }}
/>
${component}`;
  const result = await transform(withTrailingComma);
  assert(result);

  expect(result.code).not.toMatch(/,\s*,/);
  expect(result.code).toContain("extend: (ceClass) =>");
  const { compile } = await import("svelte/compiler");
  // must compile cleanly as a custom element
  expect(() =>
    compile(result.code, { customElement: true, generate: "client" }),
  ).not.toThrow();
});

test("respects a user-provided extend", async () => {
  const withExtend = `<svelte:options customElement={{ extend: (Class) => Class }} />
${component}`;
  const result = await transform(withExtend);
  assert(result);

  expect(result.code).not.toContain("__svebcomponentsHydratable");
  expect(result.code).not.toContain("@svebcomponents/ssr/hydration");
  // props are still inferred and injected
  expect(result.code).toContain('title: {attribute: "title"');
});

test("leaves a callback-only component with a custom extend untouched", async () => {
  const code = `<svelte:options customElement={{ extend: (Class) => Class }} />
<script lang="ts">
  let { callback }: { callback: () => void } = $props();
</script>`;
  expect(await transform(code)).toBeNull();
});

test("injects extend even when the component has no props", async () => {
  const propless = `<script lang="ts">
  const doubled = 2 * 2;
</script>

<p>{doubled}</p>
`;
  const result = await transform(propless);
  assert(result);

  expect(result.code).toContain(
    "extend: (ceClass) => __svebcomponentsHydratable(ceClass, __svebcomponentsHydrationHost)",
  );
  expect(result.code).not.toContain("props:");
});

test("expands a string-shorthand tag with extend, even with no props", async () => {
  const propless = `<svelte:options customElement="my-tag" />
<script lang="ts">
  const doubled = 2 * 2;
</script>

<p>{doubled}</p>
`;
  const result = await transform(propless);
  assert(result);

  expect(result.code).toContain('tag: "my-tag"');
  expect(result.code).toContain(
    "extend: (ceClass) => __svebcomponentsHydratable(ceClass, __svebcomponentsHydrationHost)",
  );
  expect(result.code).not.toContain("props:");
  // no leftover string-form attribute, and only one customElement attribute
  expect(result.code).not.toContain('customElement="my-tag"');
  expect(result.code.match(/customElement=\{\{/g)).toHaveLength(1);

  const { compile } = await import("svelte/compiler");
  expect(() =>
    compile(result.code, { customElement: true, generate: "client" }),
  ).not.toThrow();
});

test("skips modules carrying the ignore pragma", async () => {
  const ignored = `<!-- svebcomponents:auto-options-ignore -->
${component}`;
  const result = await transform(ignored);
  expect(result).toBe(null);
});

test("does not inject anything when hydratable is off and there are no props", async () => {
  const propless = `<script lang="ts">
  const doubled = 2 * 2;
</script>

<p>{doubled}</p>
`;
  const result = await autoOptions().transform(propless, svelteId);
  expect(result).toBe(null);
});

test("injects the imports after a generics attribute containing a `>`", async () => {
  // regression: the injection point used to be found by scanning for the
  // first `>` after `<script`, which lands inside a generics attribute whose
  // value contains one — corrupting the attribute so the file no longer parses
  const withGenerics = `<script lang="ts" generics="TData = DefaultDataPoint<'radar'>, TLabel = unknown">
  let { title }: { title: string } = $props();
</script>

<h1>{title}</h1>
`;
  const result = await transform(withGenerics);
  assert(result);

  expect(result.code).toContain(
    `generics="TData = DefaultDataPoint<'radar'>, TLabel = unknown"`,
  );
  expect(result.code).toContain("extend: (ceClass) =>");

  const { compile } = await import("svelte/compiler");
  expect(() =>
    compile(result.code, {
      customElement: true,
      generate: "client",
      filename: svelteId,
    }),
  ).not.toThrow();
});

test("injects the imports after a multiline script tag with generics", async () => {
  const withGenerics = `<script
  lang="ts"
  generics="TData = DefaultDataPoint<'doughnut'>, TLabel = unknown"
>
  let { title }: { title: string } = $props();
</script>

<h1>{title}</h1>
`;
  const result = await transform(withGenerics);
  assert(result);

  expect(result.code).toContain(
    `generics="TData = DefaultDataPoint<'doughnut'>, TLabel = unknown"`,
  );

  const { compile } = await import("svelte/compiler");
  expect(() =>
    compile(result.code, {
      customElement: true,
      generate: "client",
      filename: svelteId,
    }),
  ).not.toThrow();
});

test.each([
  '<svelte:options customElement="my-card" /><p>hello</p>',
  '<svelte:options customElement={{tag: "my-card"}} /><script module lang="ts">const value: number = 1;</script><p>{value}</p>',
])(
  "hydrates tagged components without an instance script: %s",
  async (code) => {
    const result = await transform(code);
    assert(result);
    expect(result.code).toContain("@svebcomponents/ssr/hydration");
    const { compile } = await import("svelte/compiler");
    const compiled = compile(result.code, { customElement: true });
    expect(compiled.js.code).toContain("__svebcomponentsHydratable(");
    expect(await autoOptions().transform(code, svelteId)).toBeNull();
  },
);

test("does not add scripts to static untagged children", async () => {
  expect(await transform("<p>hi</p>")).toBeNull();
});

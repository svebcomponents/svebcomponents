import { compile, parse } from "svelte/compiler";
import { assert, expect, test } from "vitest";
import autoOptions from "./autoOptions";

const svelteId = "test.svelte";

test("auto-options transform is a noop for non-svelte modules", async () => {
  const result = await autoOptions().transform("", "test.ts");
  expect(result).toBe(null);
});

const fixtures = import.meta.glob<string>("./fixtures/*/*.svelte", {
  query: "?raw",
  import: "default",
  eager: true,
});

const cases = new Set(
  Object.keys(fixtures).map((file) => file.slice(0, file.lastIndexOf("/"))),
);
for (const directory of cases) {
  test(`auto-options plugin correctly transforms ${directory}`, async () => {
    const input = fixtures[`${directory}/input.svelte`];
    const output = fixtures[`${directory}/output.svelte`];
    assert(input && output, "fixture needs both input and output");
    const result = await autoOptions().transform(input, svelteId);
    assert(result);
    expect(result.code).toBe(output);
    compile(result.code, { customElement: true });
  });
}

const countScript = `<script lang="ts">let { count }: { count: number } = $props();</script>`;

test.each([
  "<svelte:options runes></svelte:options>",
  "<svelte:options customElement=\"{{ tag: 'my-el' }}\" />",
  '<svelte:options customElement={{ tag: "my-el" /* title, etc. */ }} />',
  '<svelte:options customElement={{ tag: "my-el" // title, etc.\n }} />',
  '<svelte:options customElement={{ tag: "my-el" /* title, etc. */, }} />',
])("preserves valid options and their separators in %s", async (options) => {
  const result = await autoOptions({ hydratable: true }).transform(
    options + countScript,
    svelteId,
  );
  assert(result);
  compile(result.code, { customElement: true });
  const element = parse(result.code, { modern: true }).options?.customElement;
  expect(element?.props?.["count"]?.type).toBe("Number");
  expect(element?.extend).toBeDefined();
  if (options.includes("my-el")) expect(element?.tag).toBe("my-el");
});

test("round-trips an explicit attribute as a literal in generated options", async () => {
  const attribute = 'a"b\\c\nd';
  const options = `<svelte:options customElement={{ props: { count: { attribute: ${JSON.stringify(attribute)} } } }} />`;
  const result = await autoOptions().transform(options + countScript, svelteId);
  assert(result);
  compile(result.code, { customElement: true });
  expect(
    parse(result.code, { modern: true }).options?.customElement?.props?.[
      "count"
    ],
  ).toEqual({
    attribute,
    type: "Number",
    reflect: true,
  });
});

test("skips non-identifier prop keys without breaking valid siblings", async () => {
  const code = `<script lang="ts">
    let { "aria-label": label, "myCount": count = 0 }: {
      "aria-label": string;
      "myCount"?: number;
      [name: string]: unknown;
    } = $props();
  </script>`;
  const result = await autoOptions().transform(code, svelteId);
  assert(result);
  compile(result.code, { customElement: true });
  expect(
    parse(result.code, { modern: true }).options?.customElement?.props,
  ).toEqual({
    myCount: { attribute: "my-count", reflect: true, type: "Number" },
  });
});

test("keeps all source offsets aligned after a byte order mark", async () => {
  const code =
    '\uFEFF<svelte:options customElement="my-counter"/>' + countScript;
  const result = await autoOptions({ hydratable: true }).transform(
    code,
    svelteId,
  );
  assert(result);
  compile(result.code, { customElement: true });
  expect(parse(result.code, { modern: true }).options?.customElement?.tag).toBe(
    "my-counter",
  );
});

test("keeps a byte order mark at the start when prepending options", async () => {
  const result = await autoOptions().transform(
    "\uFEFF" + countScript,
    svelteId,
  );
  assert(result);
  expect(result.code.startsWith("\uFEFF<svelte:options")).toBe(true);
  compile(result.code, { customElement: true });
});

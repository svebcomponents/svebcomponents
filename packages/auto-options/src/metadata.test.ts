import { describe, expect, test } from "vitest";

import { analyzeComponent } from "./analyze.js";
import { parseJsDoc } from "./metadata.js";

const analyze = (source: string) => {
  const result = analyzeComponent(source, "Test.svelte");
  if (!result) throw new Error("expected the component to be analyzed");
  return result;
};

describe("tag name", () => {
  test("is read from the object form", () => {
    expect(
      analyze(`<svelte:options customElement={{ tag: 'my-el' }} />`).tagName,
    ).toBe("my-el");
  });

  test("is read from the string shorthand", () => {
    expect(analyze(`<svelte:options customElement="my-el" />`).tagName).toBe(
      "my-el",
    );
  });

  test("is read alongside other custom element options", () => {
    expect(
      analyze(
        `<svelte:options customElement={{ shadow: 'none', tag: 'my-el', props: { a: { type: 'Number' } } }} />`,
      ).tagName,
    ).toBe("my-el");
  });

  test("is null for a component that declares no custom element", () => {
    expect(analyze(`<p>hi</p>`).tagName).toBeNull();
  });

  test("is null when the object form omits a tag", () => {
    // svelte rejects a non-literal `tag` outright ("Tag name must be lowercase
    // and hyphenated"), so an unresolvable tag is impossible — absent is the
    // only way there is no tag to record
    expect(
      analyze(`<svelte:options customElement={{ shadow: 'none' }} />`).tagName,
    ).toBeNull();
  });
});

describe("component description", () => {
  test("publishes slots and events known only from documentation and skips empty tags", () => {
    const { metadata } = analyze(`<!-- @component
      @slot - Default content.
      @slot panel - Dynamic panel.
      @event selected - Dispatched by a helper.
      @event
      @event activated
    -->`);
    expect(metadata.slots).toEqual([
      { name: "", description: "Default content." },
      { name: "panel", description: "Dynamic panel." },
    ]);
    expect(metadata.events).toEqual([
      { name: "selected", description: "Dispatched by a helper." },
      { name: "activated" },
    ]);
  });

  test("is read from the @component comment", () => {
    const { metadata } = analyze(
      `<!-- @component A friendly button. -->\n<button>go</button>`,
    );
    expect(metadata.description).toBe("A friendly button.");
  });

  test("is absent when no @component comment exists", () => {
    const { metadata } = analyze(`<!-- just a note -->\n<button>go</button>`);
    expect(metadata.description).toBeUndefined();
  });
});

describe("props", () => {
  const source = `<svelte:options customElement={{ tag: 'my-el' }} />
<script lang="ts">
  interface Props {
    /** The visible label. */
    label: string;
    /** How many times to repeat. */
    count?: number;
    onSelect?: (value: string) => void;
  }
  let { label, count = 3, onSelect }: Props = $props();
</script>
<button>{label}</button>`;

  test("carry their JSDoc description", () => {
    const { metadata } = analyze(source);
    const label = metadata.props.find((prop) => prop.name === "label");
    expect(label?.description).toBe("The visible label.");
  });

  test("carry the declared TypeScript type verbatim", () => {
    const { metadata } = analyze(source);
    expect(metadata.props.find((prop) => prop.name === "count")?.typeText).toBe(
      "number",
    );
    expect(
      metadata.props.find((prop) => prop.name === "onSelect")?.typeText,
    ).toBe("(value: string) => void");
  });

  test("carry their default value expression", () => {
    const { metadata } = analyze(source);
    expect(metadata.props.find((prop) => prop.name === "count")?.default).toBe(
      "3",
    );
  });

  test("mark function props as property-only with no attribute", () => {
    const { metadata } = analyze(source);
    const onSelect = metadata.props.find((prop) => prop.name === "onSelect");
    expect(onSelect?.propertyOnly).toBe(true);
    expect(onSelect?.attribute).toBeUndefined();
  });

  test("kebab-case the attribute name of serializable props", () => {
    const { metadata } = analyze(`<script lang="ts">
  let { myLabel }: { myLabel: string } = $props();
</script>`);
    expect(
      metadata.props.find((prop) => prop.name === "myLabel")?.attribute,
    ).toBe("my-label");
  });

  test("record optionality from the type annotation", () => {
    const { metadata } = analyze(source);
    expect(metadata.props.find((prop) => prop.name === "label")?.optional).toBe(
      false,
    );
    expect(metadata.props.find((prop) => prop.name === "count")?.optional).toBe(
      true,
    );
  });
});

describe("slots", () => {
  test("collects the default and named slots", () => {
    const { metadata } = analyze(`<div><slot /><slot name="footer" /></div>`);
    expect(metadata.slots.map((slot) => slot.name).sort()).toEqual([
      "",
      "footer",
    ]);
  });

  test("deduplicates repeated slot names", () => {
    const { metadata } = analyze(
      `<div><slot name="a" /><slot name="a" /></div>`,
    );
    expect(metadata.slots).toHaveLength(1);
  });

  test("skips dynamically named slots", () => {
    const { metadata } = analyze(
      `<script>const n = 'x';</script><slot name={n} />`,
    );
    expect(metadata.slots).toHaveLength(0);
  });

  test("takes descriptions from @slot tags", () => {
    const { metadata } = analyze(
      `<!-- @component\n@slot footer - The bottom area.\n-->\n<slot name="footer" />`,
    );
    expect(metadata.slots).toEqual([
      { name: "footer", description: "The bottom area." },
    ]);
  });
});

describe("events", () => {
  test("collects an event dispatched on $host()", () => {
    const { metadata } = analyze(`<script lang="ts">
  const emit = () => $host().dispatchEvent(new CustomEvent("change"));
</script>`);
    expect(metadata.events).toEqual([{ name: "change" }]);
  });

  test("captures the explicit detail type verbatim", () => {
    const { metadata } = analyze(`<script lang="ts">
  interface Detail { id: string }
  const emit = () =>
    $host().dispatchEvent(new CustomEvent<Detail>("change", { detail: { id: "a" } }));
</script>`);
    expect(metadata.events).toEqual([
      { name: "change", detailTypeText: "Detail" },
    ]);
  });

  test("captures an inline detail type", () => {
    const { metadata } = analyze(`<script lang="ts">
  const emit = () =>
    $host().dispatchEvent(new CustomEvent<{ id: string }>("change"));
</script>`);
    expect(metadata.events[0]?.detailTypeText).toBe("{ id: string }");
  });

  test("omits the detail type when it is only inferred from the value", () => {
    const { metadata } = analyze(`<script lang="ts">
  const emit = () =>
    $host().dispatchEvent(new CustomEvent("change", { detail: { id: "a" } }));
</script>`);
    expect(metadata.events[0]?.detailTypeText).toBeUndefined();
  });

  test("follows optional chaining and template expressions", () => {
    const { metadata } = analyze(
      `<button onclick={() => $host()?.dispatchEvent(new CustomEvent("go"))}>go</button>`,
    );
    expect(metadata.events).toEqual([{ name: "go" }]);
  });

  test("follows a $host() alias", () => {
    const { metadata } = analyze(`<script lang="ts">
  const host = $host();
  const emit = () => host.dispatchEvent(new CustomEvent("aliased"));
</script>`);
    expect(metadata.events).toEqual([{ name: "aliased" }]);
  });

  test("ignores dispatches on unrelated elements", () => {
    const { metadata } = analyze(`<script lang="ts">
  const emit = () => document.body.dispatchEvent(new CustomEvent("nope"));
</script>`);
    expect(metadata.events).toHaveLength(0);
  });

  test("ignores non-literal event names", () => {
    const { metadata } = analyze(`<script lang="ts">
  const name = "dynamic";
  const emit = () => $host().dispatchEvent(new CustomEvent(name));
</script>`);
    expect(metadata.events).toHaveLength(0);
  });

  test("takes descriptions from @event tags", () => {
    const { metadata } = analyze(
      `<!-- @component\n@event change - Fired on change.\n-->\n<script lang="ts">
  const emit = () => $host().dispatchEvent(new CustomEvent("change"));
</script>`,
    );
    expect(metadata.events).toEqual([
      { name: "change", description: "Fired on change." },
    ]);
  });
});

describe("css custom properties", () => {
  test("collects properties the component reads but does not define", () => {
    const { metadata } = analyze(
      `<div>hi</div><style>div { color: var(--my-color); }</style>`,
    );
    expect(metadata.cssProperties).toEqual([{ name: "--my-color" }]);
  });

  test("records the fallback as the default", () => {
    const { metadata } = analyze(
      `<div>hi</div><style>div { color: var(--my-color, red); }</style>`,
    );
    expect(metadata.cssProperties).toEqual([
      { name: "--my-color", default: "red" },
    ]);
  });

  test("omits properties the component defines itself", () => {
    const { metadata } = analyze(
      `<div>hi</div><style>div { --internal: 2px; padding: var(--internal); }</style>`,
    );
    expect(metadata.cssProperties).toHaveLength(0);
  });

  test("takes descriptions from @cssprop tags", () => {
    const { metadata } = analyze(
      `<!-- @component\n@cssprop --my-color - The text colour.\n-->\n<div>hi</div><style>div { color: var(--my-color); }</style>`,
    );
    expect(metadata.cssProperties).toEqual([
      { name: "--my-color", description: "The text colour." },
    ]);
  });

  test("accepts an undocumented property declared only via @cssproperty", () => {
    const { metadata } = analyze(
      `<!-- @component\n@cssproperty --themed - Set by a theme.\n-->\n<div>hi</div>`,
    );
    expect(metadata.cssProperties).toEqual([
      { name: "--themed", description: "Set by a theme." },
    ]);
  });
});

describe("parseJsDoc", () => {
  test("separates the description from tags", () => {
    expect(parseJsDoc("* A thing.\n * @slot footer - Bottom.\n ")).toEqual({
      description: "A thing.",
      tags: [{ tag: "slot", value: "footer - Bottom." }],
    });
  });

  test("continues a tag value across lines", () => {
    expect(parseJsDoc("* @event go - Fired\n * when clicked.\n ").tags).toEqual(
      [{ tag: "event", value: "go - Fired\nwhen clicked." }],
    );
  });
});

describe("opt-out", () => {
  test("returns null for components carrying the ignore marker", () => {
    expect(
      analyzeComponent(
        `<!-- svebcomponents:auto-options-ignore -->\n<p>hi</p>`,
        "Ignored.svelte",
      ),
    ).toBeNull();
  });
});

describe("typed prop inference", () => {
  test("does not combine mutually exclusive prop shapes", () => {
    const { metadata } = analyze(`<script lang="ts">
      let props: { count: number } | { text: string } = $props();
    </script>`);
    expect(metadata.props).toEqual([]);
  });

  test("avoids reflecting unsupported literal, keyword and operator types", () => {
    const { metadata } = analyze(`<script lang="ts">
      let props: { count: 42n; value: unknown; field: keyof { a: string } } = $props();
    </script>`);
    expect(metadata.props.map((p) => [p.typeText, p.type, p.reflects])).toEqual(
      [
        ["42n", "String", false],
        ["unknown", "String", false],
        ["keyof { a: string }", "String", false],
      ],
    );
  });

  test("combines explicit fields with type-based defaults", () => {
    const { props } = analyze(`<svelte:options customElement={{ props: {
      count: { reflect: false },
      options: { attribute: "data-options" },
      remote: { attribute: "remote-data" },
      explicit: { type: "Array" },
      flag: { reflect: true },
    } }} />
    <script lang="ts">
      import type { Remote } from "./data";
      let props: { count: number; options: { id: string }; remote: Remote; explicit: string; flag: boolean } = $props();
    </script>`);
    expect(props).toEqual({
      count: { attributeName: "count", type: "Number", isReflected: false },
      options: {
        attributeName: "data-options",
        type: "Object",
        isReflected: false,
      },
      remote: {
        attributeName: "remote-data",
        type: "String",
        isReflected: false,
      },
      explicit: {
        attributeName: "explicit",
        type: "Array",
        isReflected: false,
      },
      flag: { attributeName: "flag", type: "Boolean", isReflected: true },
    });
  });
  test("follows aliases and preserves defaults for quoted prop names", () => {
    const { metadata } = analyze(`<script lang="ts">
      interface BaseProps { "myCount"?: -1 | 1; [name: string]: unknown }
      type Props = BaseProps;
      let { "myCount": count = -1 }: Props = $props();
    </script>`);
    expect(metadata.props).toEqual([
      {
        name: "myCount",
        attribute: "my-count",
        reflects: true,
        type: "Number",
        typeText: "-1 | 1",
        optional: true,
        default: "-1",
        propertyOnly: false,
      },
    ]);
  });
  test("ignores computed and unnamed signatures and tolerates missing annotations", () => {
    const { metadata } = analyze(`<script lang="ts">
      interface Props { (): string; [Symbol.iterator](): Iterator<number>; title; }
      let props: Props = $props();
    </script>`);
    expect(metadata.props.map((prop) => prop.name)).toEqual(["title"]);
  });
  test("treats methods and parenthesized callbacks as property-only, including inherited object names", () => {
    const { metadata } = analyze(`<script lang="ts">
      interface Props { onSave?(value: string): boolean; callback?: (() => void) | null; toString(): string }
      let { onSave, callback, toString }: Props = $props();
    </script>`);
    expect(
      metadata.props.map((p) => [p.name, p.propertyOnly, p.typeText]),
    ).toEqual([
      ["onSave", true, "(value: string) => boolean"],
      ["callback", true, "(() => void) | null"],
      ["toString", true, "() => string"],
    ]);
  });
  test("does not recurse forever on malformed circular aliases", () => {
    const { props } = analyze(`<script lang="ts">
      type A = B;
      type B = A;
      let props: { data: A; count: number } = $props();
    </script>`);
    expect(props["data"]).toMatchObject({ type: "String", isReflected: false });
    expect(props["count"]?.type).toBe("Number");
  });
  test("uses the Array converter for readonly arrays and tuples", () => {
    const { metadata } = analyze(`<script lang="ts">
      let props: { a: readonly number[]; b: ReadonlyArray<string>; c: readonly [number, number] } = $props();
    </script>`);
    expect(metadata.props.map((p) => [p.type, p.reflects])).toEqual([
      ["Array", false],
      ["Array", false],
      ["Array", false],
    ]);
  });
  test("does not reflect unions with complex or imported values", () => {
    const { metadata } = analyze(`<script lang="ts">
      import type { User } from "./data";
      let props: { user: string | User; ids: string | string[] } = $props();
    </script>`);
    expect(metadata.props.map((p) => [p.type, p.reflects])).toEqual([
      ["String", false],
      ["String", false],
    ]);
  });
});

test("follows exported types in both scripts and keeps referenced imports", () => {
  const { metadata } = analyze(`<script module lang="ts">
    import type { Remote } from "./data.js";
    export interface Base { count: number }
    export interface Options extends Base { data?: Remote }
  </script>
  <script lang="ts">
    export type Props = Options & { visible: boolean };
    let props: Props = $props();
  </script>`);
  expect(metadata.props.map((p) => [p.name, p.type, p.reflects])).toEqual([
    ["count", "Number", true],
    ["data", "String", false],
    ["visible", "Boolean", true],
  ]);
  expect(metadata.imports).toEqual([
    {
      text: 'import type { Remote } from "./data.js";',
      source: "./data.js",
      names: ["Remote"],
    },
  ]);
  expect(metadata.localTypes).toContainEqual({
    name: "Base",
    text: "interface Base { count: number }",
  });
});

test("does not publish ordinary implementation comments as JSDoc", () => {
  const { metadata } = analyze(`<!-- @components list -->
  <script lang="ts">
    interface Props {
      /* internal note */
      count: number;
    }
    let props: Props = $props();
  </script>`);
  expect(metadata.description).toBeUndefined();
  expect(metadata.props[0]?.description).toBeUndefined();
});

test("keeps nested CSS fallbacks intact and ignores var() inside strings", () => {
  const { metadata } = analyze(`<style>
    p {
      color: var(--color, var(--theme, rgb(1, 2, 3)));
      width: calc(2 * var(--width, calc(1em + 2px)));
      content: "var(--fake)" var(--label, "a)b");
      background: myvar(--other);
      border-color: var(--color, red);
    }
  </style>`);
  expect(metadata.cssProperties).toEqual([
    { name: "--color", default: "var(--theme, rgb(1, 2, 3))" },
    { name: "--theme", default: "rgb(1, 2, 3)" },
    { name: "--width", default: "calc(1em + 2px)" },
    { name: "--label", default: '"a)b"' },
  ]);
});

test("follows static bracket dispatches and skips computed method variables", () => {
  const { metadata } = analyze(`<script>
    const dispatchEvent = "unrelated";
    $host()[dispatchEvent](new CustomEvent("ignored"));
    $host()["dispatchEvent"](new CustomEvent("recorded"));
  </script>`);
  expect(metadata.events).toEqual([{ name: "recorded" }]);
});

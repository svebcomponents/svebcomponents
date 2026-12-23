import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { render } from "svelte/server";
import type { Component } from "svelte";
import { build } from "tsdown";
import { expect, it } from "vitest";
import createSsrTsdownConfig from "../tsdown/svebcomponentsSsrConfig.js";

it("renders native slots, escaped attributes and fallback content with the installed Svelte renderer", async () => {
  // Compile a real component to exercise virtual-module resolution, including
  // packages where Svelte is an external peer dependency.
  const cwd = await fs.mkdtemp(path.resolve(".slot-test-"));
  try {
    const entry = path.join(cwd, "Slots.svelte");
    const outDir = path.join(cwd, "dist");
    await fs.writeFile(
      entry,
      `<script>let { attrs } = $props();</script>
       <slot name="heading" {...attrs}>Heading</slot><slot />`,
    );
    await build({
      ...createSsrTsdownConfig({ entry, outDir }),
      logLevel: "silent",
    });
    const module = (await import(
      /* @vite-ignore */ pathToFileURL(path.join(outDir, "Slots.js")).href
    )) as { default: Component<{ attrs: Record<string, string> }> };
    const { body } = render(module.default, {
      props: {
        attrs: {
          title: 'A & "B"',
          "invalid key": "omit",
          onclick: "omit",
        },
      },
    });
    expect(body).toContain(
      '<slot name="heading" title="A &amp; &quot;B&quot;">Heading</slot>',
    );
    expect(body).toContain("<slot></slot>");
    expect(body).not.toContain("omit");
  } finally {
    await fs.rm(cwd, { force: true, recursive: true });
  }
}, 30_000);

import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { pluginDedupe } from "./pluginDedupe.js";

const resolve = async (source: string, importer?: string) => {
  const { resolveId } = pluginDedupe(["svelte", "esm-env"]);
  if (!resolveId || typeof resolveId === "function")
    throw new Error("expected ordered resolve hook");
  expect(resolveId.order).toBe("pre");
  const resolver = vi.fn().mockResolvedValue({ id: "/root/runtime.js" });
  const result = await resolveId.handler.call(
    { resolve: resolver } as never,
    source,
    importer,
    { isEntry: false } as never,
  );
  return { resolver, result };
};

describe("pluginDedupe", () => {
  it.each(["svelte", "svelte/internal/client", "esm-env"])(
    "resolves %s from the project root without recursively invoking itself",
    async (source) => {
      const { resolver, result } = await resolve(
        source,
        "/linked/component.js",
      );
      expect(result).toEqual({ id: "/root/runtime.js" });
      expect(resolver).toHaveBeenCalledExactlyOnceWith(
        source,
        path.resolve("package.json"),
        { isEntry: false, skipSelf: true },
      );
    },
  );

  it.each([
    ["svelte", undefined],
    ["\0svelte", "/linked/component.js"],
    ["svelte-extra", "/linked/component.js"],
    ["./svelte", "/linked/component.js"],
  ])(
    "ignores entry, virtual, and unrelated specifiers (%s)",
    async (source, importer) => {
      const { resolver, result } = await resolve(source, importer);
      expect(result).toBeNull();
      expect(resolver).not.toHaveBeenCalled();
    },
  );
});

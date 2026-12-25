import { parseAst } from "rolldown/parseAst";
import { describe, expect, it } from "vitest";
import { pluginGuardSvelteDomInit } from "./pluginGuardSvelteDomInit.js";

const moduleId = "/pkg/node_modules/svelte/src/internal/init-operations.js";

const transform = (code: string, id = moduleId) => {
  const { transform } = pluginGuardSvelteDomInit();
  if (typeof transform !== "function") throw new Error("expected transform");
  return transform.call(
    { parse: parseAst } as never,
    code,
    id,
    undefined as never,
  ) as { code: string } | null;
};

describe("pluginGuardSvelteDomInit", () => {
  it.each([moduleId, moduleId.replaceAll("/", "\\")])(
    "skips eager initialization in Node and runs it synchronously in a browser (%s)",
    (id) => {
      const result = transform("init_operations(); after();", id);
      expect(result).not.toBeNull();
      const calls: string[] = [];
      const run = new Function(
        "window",
        "init_operations",
        "after",
        result!.code,
      );
      const init = () => calls.push("init");
      const after = () => calls.push("after");

      run(undefined, init, after);
      expect(calls).toEqual(["after"]);
      calls.length = 0;
      run({}, init, after);
      expect(calls).toEqual(["init", "after"]);
    },
  );

  it("leaves application modules and the server stub alone", () => {
    for (const id of [
      "/pkg/src/internal/init-operations.js",
      "/pkg/node_modules/svelte/src/internal/server/init-operations.js",
    ]) {
      expect(transform("init_operations();", id)).toBeNull();
    }
  });

  it("does not rewrite lazy or already guarded initialization", () => {
    expect(transform("function mount() { init_operations(); }")).toBeNull();
    expect(
      transform('if (typeof window !== "undefined") init_operations();'),
    ).toBeNull();
  });
});

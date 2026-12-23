import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const dist = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../dist/client",
);

/**
 * Static bare specifiers left in a browser bundle — the ones a browser has to
 * resolve itself, and cannot without an import map.
 *
 * Dynamic imports are deliberately not counted: the SSR shim guard is a
 * `typeof window === "undefined"` branch that never runs in a browser.
 */
const staticBareImports = (code: string): string[] => {
  const file = ts.createSourceFile("bundle.js", code, ts.ScriptTarget.Latest);
  return file.statements.flatMap((statement) => {
    if (
      !ts.isImportDeclaration(statement) &&
      !ts.isExportDeclaration(statement)
    )
      return [];
    const source = statement.moduleSpecifier;
    if (!source || !ts.isStringLiteral(source)) return [];
    return /^(?:\.{1,2}\/|\/|https?:|data:)/.test(source.text)
      ? []
      : [source.text];
  });
};

describe("browser output is self-contained", () => {
  // `@svebcomponents/utils` is declared in this package's `dependencies`, which
  // is exactly what tsdown externalizes by default. Both entries below import
  // it, so if the build ever goes back to inferring what to inline from
  // dependency classification, these fail.
  //
  // This is the coverage whose absence let three separate releases ship a
  // `dist/client` no browser could load: every fixture declared a dependency,
  // none imported one, so nothing observed the difference.
  it("checks side-effect imports and re-exports, excluding dynamic imports", () => {
    expect(
      staticBareImports('import "one"; export * from "two"; import("three");'),
    ).toEqual(["one", "two"]);
  });

  it("leaves no bare specifiers in entries or shared chunks", async () => {
    const files = await readdir(dist, { recursive: true, encoding: "utf8" });
    expect(files).toEqual(expect.arrayContaining(["index.js", "helpers.js"]));
    for (const file of files.filter((name) => name.endsWith(".js"))) {
      const code = await readFile(path.join(dist, file), "utf8");
      expect(code).not.toBe("");
      expect(staticBareImports(code), file).toEqual([]);
    }
  });

  it("actually inlined the declared dependency rather than dropping it", async () => {
    // guards against the assertion above passing because the import was
    // tree-shaken away instead of bundled
    const code = await readFile(path.join(dist, "helpers.js"), "utf8");

    expect(code).toMatch(/toLowerCase/);
  });
});

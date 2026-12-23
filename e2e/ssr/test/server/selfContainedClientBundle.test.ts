import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { test, expect } from "vitest";
import ts from "typescript";

/**
 * The Svelte-bundled client build (`dist/client`) is the CDN / bare-`import`
 * drop-in: a browser loads it straight from a URL, with no bundler and no
 * import map. Every specifier it *statically* imports must therefore be
 * relative — a bare specifier that survives into this build cannot be
 * resolved by the browser at all, and the element never registers.
 *
 * This package declares `@svebcomponents/ssr` as the optional peer dependency
 * a real published component is meant to declare, which is what makes the
 * check meaningful: tsdown externalizes peer dependencies by default, so the
 * `hydratable`/HydrationHost imports auto-options injects would otherwise
 * leak out as bare specifiers here.
 */
const dir = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(dir, "../../dist/client");

// Include side-effect imports and re-exports. Ignore dynamic imports: the SSR
// shim is loaded behind a server-only guard which a browser never enters.
const staticSpecifiers = (code: string) => {
  const file = ts.createSourceFile("bundle.js", code, ts.ScriptTarget.Latest);
  return file.statements.flatMap((statement) => {
    if (
      !ts.isImportDeclaration(statement) &&
      !ts.isExportDeclaration(statement)
    )
      return [];
    const specifier = statement.moduleSpecifier;
    return specifier && ts.isStringLiteral(specifier) ? [specifier.text] : [];
  });
};

test("dist/client has no bare static imports, including in shared chunks", () => {
  const bundles = readdirSync(clientDist, {
    recursive: true,
    encoding: "utf8",
  }).filter((file) => file.endsWith(".js"));
  expect(bundles.length).toBeGreaterThan(0);
  for (const file of bundles) {
    const code = readFileSync(path.join(clientDist, file), "utf8");
    const bare = staticSpecifiers(code).filter(
      (specifier) =>
        !specifier.startsWith("./") && !specifier.startsWith("../"),
    );
    expect(bare, file).toEqual([]);
  }
});

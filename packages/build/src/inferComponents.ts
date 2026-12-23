import path from "node:path";
import { defineConfig, DefineConfigOptions } from "./index.js";
import { existsSync } from "node:fs";
import { type UserConfig } from "tsdown";
import type { SvelteBuildConfig } from "@svebcomponents/ssr/svelte-config";
import { createModuleConfig } from "./moduleConfig.js";

type ExportValue = {
  types?: string;
  import?: string;
  default?: string;
};

type SourceEntry = {
  entry: string;
  kind: "component" | "module";
};

/**
 * Dependencies the package wants its browser output to leave external,
 * declared as `{ "svebcomponents": { "neverBundle": ["some-package"] } }`.
 *
 * The browser builds inline every bare specifier, since that output is loaded
 * without a module resolver. This is the opt-out for the rare dependency a
 * package genuinely wants the host to provide.
 *
 * Malformed values are ignored rather than failing the build, but warned about:
 * a typo should not stop a component compiling or silently change its bundle.
 */
const readNeverBundle = (packageJson: object): string[] => {
  const config = (packageJson as { svebcomponents?: unknown }).svebcomponents;
  if (config === undefined) return [];
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    console.warn(
      '[svebcomponents]: package.json "svebcomponents" must be an object; ignoring it.',
    );
    return [];
  }
  const patterns = (config as { neverBundle?: unknown }).neverBundle;
  if (patterns === undefined) return [];
  if (!Array.isArray(patterns)) {
    console.warn(
      '[svebcomponents]: package.json "svebcomponents.neverBundle" must be an array of strings; ignoring it.',
    );
    return [];
  }
  const valid = patterns.filter(
    (pattern): pattern is string => typeof pattern === "string",
  );
  if (valid.length !== patterns.length) {
    console.warn(
      '[svebcomponents]: package.json "svebcomponents.neverBundle" must contain only strings; ignoring invalid entries.',
    );
  }
  return valid;
};

// These targets determine the directories the CLI cleans recursively. Check
// each path before normalization can hide invalid segments or change its root.
const assertOutputPath = (key: string, target: string): void => {
  const segments = target.split("/");
  if (
    !target.startsWith("./dist/") ||
    segments
      .slice(1)
      .some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          part.toLowerCase() === "node_modules",
      ) ||
    /[\\%?#*:]/.test(target) ||
    Array.from(target).some((char) => char.charCodeAt(0) < 32) ||
    path.posix.extname(target) !== ".js"
  ) {
    throw new Error(
      `[svebcomponents]: export "${key}" must point to a concrete .js file under ./dist/. Got "${target}". Use a manual config for other output directories.`,
    );
  }
};

const assertNoAlternateRuntimeTargets = (
  exportName: string,
  value: ExportValue,
): void => {
  if (
    value.default !== undefined &&
    value.import !== undefined &&
    value.default !== value.import
  ) {
    throw new Error(
      `[svebcomponents]: export "${exportName}" specifies different "import" and "default" targets. Keep one runtime build target.`,
    );
  }
  for (const [condition, target] of Object.entries(value)) {
    if (["types", "import", "default"].includes(condition)) continue;
    if (typeof target !== "string") continue;
    throw new Error(
      `[svebcomponents]: package.json export "${exportName}" declares the unsupported runtime condition "${condition}". Keep one "default" or "import" build target.`,
    );
  }
};

const resolveSourceEntry = (entryPath: string): SourceEntry => {
  // `entryPath` originates from package.json `exports`, which are always posix
  // ("./dist/client/index.js"). We therefore treat every path here as posix.
  // The `existsSync` filesystem checks are safe with posix separators because
  // Node's fs APIs accept forward slashes on Windows as well.
  const sourceBase = entryPath
    .replace("dist/client", "src")
    .slice(0, -".js".length);
  const candidates = [
    { entry: `${sourceBase}.svelte`, kind: "component" as const },
    { entry: `${sourceBase}.ts`, kind: "module" as const },
    { entry: `${sourceBase}.js`, kind: "module" as const },
  ].filter(({ entry }) => existsSync(entry));

  if (candidates.length === 0) {
    throw new Error(
      `[svebcomponents]: could not find a source for ${entryPath}. Expected exactly one of ${sourceBase}.svelte, ${sourceBase}.ts, or ${sourceBase}.js.`,
    );
  }
  if (candidates.length > 1) {
    throw new Error(
      `[svebcomponents]: multiple sources match ${entryPath}: ${candidates.map(({ entry }) => entry).join(", ")}. Keep exactly one matching source or use an explicit svebcomponents config.`,
    );
  }
  return candidates[0]!;
};

export const inferComponents = (
  packageJson: unknown,
  svelteConfig?: SvelteBuildConfig,
): UserConfig[] => {
  if (!(
    typeof packageJson === "object" &&
    packageJson !== null &&
    "exports" in packageJson &&
    typeof packageJson.exports === "object" &&
    packageJson.exports !== null
  )) {
    return [];
  }
  const exports = packageJson.exports as Record<string, ExportValue>;
  const neverBundle = readNeverBundle(packageJson);
  return Object.entries(packageJson.exports).flatMap(([key, value]) => {
    if (typeof value !== "object" || value === null) return [];
    const esmPath = value["default"] ?? value["import"];
    // we skip all entries that do not point to dist/client
    if (typeof esmPath !== "string" || !esmPath.startsWith("./dist/client/")) {
      return [];
    }
    assertOutputPath(key, esmPath);
    assertNoAlternateRuntimeTargets(key, value);
    // All values below are derived from posix `exports` paths and flow into
    // generated import specifiers, so we must keep them posix (forward slashes)
    // on every platform, including Windows.
    const outDir = path.posix.normalize(path.posix.dirname(esmPath));
    const source = resolveSourceEntry(esmPath);
    const entry = path.posix.normalize(source.entry);

    if (source.kind === "module") {
      return [createModuleConfig({ entry, outDir, neverBundle })];
    }

    const config: DefineConfigOptions = {
      entry,
      outDir,
      neverBundle,
      svelteConfig,
    };
    const ssrExportDeclaration = `${key}/ssr`;
    const ssr = ssrExportDeclaration in exports;
    config.ssr = ssr;
    if (ssr) {
      const ssrExport = exports[ssrExportDeclaration];
      if (!ssrExport || typeof ssrExport !== "object") {
        throw new Error(
          "[svebcomponents]: could not find expected ESM ssr export.",
        );
      }
      const ssrPath = ssrExport["default"] ?? ssrExport["import"];
      if (typeof ssrPath !== "string") {
        throw new Error(
          "[svebcomponents]: could not find expected ESM ssr export.",
        );
      }
      assertOutputPath(ssrExportDeclaration, ssrPath);
      assertNoAlternateRuntimeTargets(ssrExportDeclaration, ssrExport);
      const ssrOutDir = path.posix.dirname(ssrPath);
      config.ssrOutDir = path.posix.normalize(ssrOutDir);
      // The declared ssr export (e.g. "./dist/server/button-ssr.js") dictates the
      // basename of the generated renderer entry file ("button-ssr"). Threading it
      // through keeps the generated file matching the exported path and avoids
      // collisions when several SSR components share one ssrOutDir.
      config.ssrEntryFileName = path.posix.basename(
        ssrPath,
        path.posix.extname(ssrPath),
      );
    }
    return defineConfig(config);
  });
};

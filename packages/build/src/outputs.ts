import fs from "node:fs/promises";
import path from "node:path";
import type { UserConfig } from "tsdown";

const contains = (directory: string, file: string) => {
  const relative = path.relative(directory, file);
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
};

const validateDirectory = async (
  root: string,
  directory: string,
  sources: string[],
) => {
  const relative = path.relative(root, directory);
  const parts = relative.split(path.sep);
  if (
    !relative ||
    !contains(root, directory) ||
    parts.some((part) =>
      [".git", "node_modules"].includes(part.toLowerCase()),
    ) ||
    parts[0]?.toLowerCase() === "src" ||
    sources.some((source) => contains(directory, source))
  ) {
    throw new Error(
      `[svebcomponents]: refusing to clean "${directory}". Choose a dedicated output directory inside the package and separate from its sources.`,
    );
  }

  // rm() follows symlinks in parent components. Check each segment, even
  // when the output directory itself doesn't exist yet.
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    const stat = await fs
      .lstat(current)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    if (!stat) break;
    if (!stat.isDirectory()) {
      throw new Error(
        `[svebcomponents]: refusing to clean "${directory}". "${current}" is a symlink or file.`,
      );
    }
  }
};

/** Validate the entire build plan before deleting anything. */
export const cleanOutputDirectories = async (
  cwd: string,
  configs: UserConfig[],
): Promise<void> => {
  const dirs = new Set<string>();
  const files = new Set<string>();
  const sources: string[] = [];
  let missingEntry: string | undefined;
  const realRoot = await fs.realpath(cwd);
  for (const { cwd: configRoot, outDir, entry, plugins } of configs) {
    // tsdown resolves relative entries and outputs against its own cwd. The
    // CLI cleans and emits declarations relative to the package root.
    if (configRoot && path.resolve(cwd, configRoot) !== path.resolve(cwd)) {
      throw new Error(
        "[svebcomponents]: tsdown cwd must match the package root. Set entry and outDir relative to the package instead.",
      );
    }
    const entries =
      typeof entry === "string" ? [entry] : Object.values(entry ?? {});
    for (const source of entries) {
      if (typeof source !== "string") continue;
      const input = path.resolve(cwd, source);
      sources.push(input);
      // A linked entry can point into an otherwise unrelated output tree.
      // Compare both the link and its target in the same root coordinates,
      // including when the package itself is accessed through a symlink.
      const target = await fs
        .realpath(input)
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      if (target) {
        sources.push(path.resolve(cwd, path.relative(realRoot, target)));
      } else if (
        /\.(svelte|[cm]?[jt]s)$/.test(source) &&
        !/[?*[{]/.test(source)
      ) {
        // The conventional fallback and manual configs can point to an
        // absent file. Keep previous builds intact if we cannot even start.
        // Leave glob expansion and virtual identifiers to tsdown.
        missingEntry ??= source;
      }
    }
    if (typeof outDir !== "string") continue;
    const directory = path.resolve(cwd, outDir);
    dirs.add(directory);

    // Check generated renderer entries as well as ordinary bundler outputs.
    // Parallel builds sharing a directory must never write the same file.
    const basenames =
      typeof entry === "object" && !Array.isArray(entry) && entry
        ? Object.keys(entry)
        : entries
            .filter((source): source is string => typeof source === "string")
            .map((source) => path.parse(source).name);
    for (const plugin of Array.isArray(plugins) ? plugins : [plugins]) {
      if (
        plugin &&
        typeof plugin === "object" &&
        "name" in plugin &&
        plugin.name === "svebcomponents:generate-ssr-entry" &&
        "api" in plugin
      ) {
        const name = plugin.api?.entryFileName;
        if (typeof name === "string") basenames.push(name);
      }
    }
    for (const basename of basenames) {
      const file = path.resolve(directory, `${basename}.js`);
      if (!contains(directory, file) || files.has(file)) {
        throw new Error(
          `[svebcomponents]: invalid or conflicting build output "${file}". Use distinct filenames for components and SSR entries.`,
        );
      }
      files.add(file);
    }
  }

  for (const dir of dirs) await validateDirectory(cwd, dir, sources);
  if (missingEntry) {
    throw new Error(
      `[svebcomponents]: missing entry "${missingEntry}". No output was cleaned.`,
    );
  }
  // A package can export both dist/client and dist/client/nested entries.
  // Removing the parent already covers every nested output.
  for (const dir of dirs) {
    if (![...dirs].some((parent) => parent !== dir && contains(parent, dir))) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
};

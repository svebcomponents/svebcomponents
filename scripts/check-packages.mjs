// Run after the workspace build. Check the actual archives, including pnpm's
// dependency rewrites and npm's file exclusions, without installing them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const packages = new Map();
for (const name of readdirSync("packages")) {
  const dir = join("packages", name);
  if (!existsSync(join(dir, "package.json"))) continue;
  const manifest = readJson(join(dir, "package.json"));
  if (!manifest.private) packages.set(manifest.name, { dir, manifest });
}

function checkArchive(root) {
  const pkg = readJson(join(root, "package.json"));
  assert(packages.has(pkg.name), "Unexpected package " + pkg.name);
  const { dir, manifest } = packages.get(pkg.name);
  assert.equal(pkg.version, manifest.version);
  const checkFile = (name) => {
    const file = resolve(root, name);
    assert(file.startsWith(root + sep), "Path outside package: " + name);
    const stat = statSync(file);
    assert(stat.isFile() && stat.size > 0, "Empty package file: " + name);
    return stat;
  };
  function checkTargets(target) {
    if (typeof target === "string") checkFile(target);
    else if (target) Object.values(target).forEach(checkTargets);
  }
  for (const [key, target] of Object.entries(pkg.exports ?? {})) {
    if (target?.types)
      assert.equal(Object.keys(target)[0], "types", pkg.name + " " + key);
    checkTargets(target);
  }
  for (const file of Object.values(pkg.bin ?? {})) {
    const stat = checkFile(file);
    if (process.platform !== "win32")
      assert(stat.mode & 0o111, file + " must be executable");
    assert(
      readFileSync(join(root, file), "utf8").startsWith("#!"),
      file + " needs a shebang",
    );
  }
  const deps = {
    ...pkg.dependencies,
    ...pkg.optionalDependencies,
    ...pkg.peerDependencies,
  };
  for (const [name, version] of Object.entries(deps)) {
    assert(
      !/^(workspace|catalog|link|file):/.test(version),
      "Local dependency: " + name,
    );
    if (manifest.dependencies?.[name] === "workspace:*") {
      assert.equal(version, packages.get(name)?.manifest.version, name);
    }
  }

  for (const file of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (file.isDirectory()) continue;
    const path = join(file.parentPath, file.name);
    const name = relative(root, path).split(sep).join("/");
    // The starter is an independent workspace with its own tests and lockfile.
    if (name.startsWith("dist/templates/")) continue;
    assert(file.isFile(), "Unexpected link: " + path);
    assert(!/\.(test|spec)\./.test(name), "Published test: " + path);
    if (name.endsWith(".map")) {
      const map = readJson(path);
      map.sources.forEach((source, i) => {
        if (map.sourcesContent?.[i] == null)
          checkFile(
            relative(
              root,
              resolve(file.parentPath, map.sourceRoot ?? "", source),
            ),
          );
      });
      continue;
    }
    if (!name.endsWith(".js") && !name.endsWith(".d.ts")) continue;
    if (name.startsWith("dist/")) {
      // The tsc and svelte-package builds preserve source paths. An output
      // with no corresponding source is probably left over from an older build.
      const base = name.slice(5).replace(/(\.d\.ts|\.js)$/, "");
      const source = base.endsWith(".svelte") ? base : base + ".ts";
      assert(
        ["src", "src/lib"].some(
          (part) =>
            existsSync(join(dir, part, source)) ||
            (name.endsWith(".d.ts") &&
              existsSync(join(dir, part, base + ".d.ts"))),
        ),
        "Stale output: " + path,
      );
    }
    const code = readFileSync(path, "utf8");
    for (const [, ref] of code.matchAll(/^\/\/# sourceMappingURL=(\S+)/gm)) {
      if (!ref.startsWith("data:"))
        checkFile(relative(root, resolve(file.parentPath, ref)));
    }
    for (const { fileName: specifier } of ts.preProcessFile(code, true, true)
      .importedFiles) {
      if (isBuiltin(specifier)) continue;
      if (specifier.startsWith(".")) {
        const target = resolve(file.parentPath, specifier);
        const typeOnly = name.endsWith(".d.ts") && !existsSync(target);
        checkFile(
          relative(root, typeOnly ? target.replace(/\.js$/, ".d.ts") : target),
        );
        continue;
      }
      const dependency = specifier
        .split("/")
        .slice(0, specifier.startsWith("@") ? 2 : 1)
        .join("/");
      const types = "@types/" + dependency.replace(/^@/, "").replace("/", "__");
      assert(
        dependency === pkg.name ||
          Object.hasOwn(deps, dependency) ||
          (name.endsWith(".d.ts") && Object.hasOwn(deps, types)),
        "Undeclared import " + specifier + " in " + path,
      );
      if (packages.has(dependency)) {
        const key = "." + specifier.slice(dependency.length);
        assert(
          packages.get(dependency).manifest.exports?.[key],
          "Missing export: " + specifier,
        );
      }
    }
  }
  console.log("Verified " + pkg.name);
  return pkg.name;
}

const work = mkdtempSync(join(tmpdir(), "sveb-pack-"));
try {
  execFileSync("pnpm", [
    "--filter",
    "./packages/*",
    "pack",
    "--pack-destination",
    work,
  ]);
  const checked = new Set();
  for (const file of readdirSync(work).filter((name) =>
    name.endsWith(".tgz"),
  )) {
    const dir = mkdtempSync(join(work, "extract-"));
    execFileSync("tar", ["-xzf", join(work, file), "-C", dir]);
    checked.add(checkArchive(join(dir, "package")));
  }
  assert.deepEqual(checked, new Set(packages.keys()));
} finally {
  rmSync(work, { recursive: true, force: true });
}

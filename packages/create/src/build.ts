import degit from "degit";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * npm leaves these out of published tarballs. `vp create` renames
 * `_gitignore` / `_npmrc` back, but only at the template root.
 */
const NPM_DROPPED_FILES = new Set([".gitignore", ".npmrc"]);

export async function prepareTemplate(stage: string) {
  const entries = await readdir(stage, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (entry.isSymbolicLink())
      throw new Error("Cannot bundle a symlink in the starter: " + entry.name);
  }

  for (const entry of entries) {
    if (!NPM_DROPPED_FILES.has(entry.name)) continue;

    const path = join(entry.parentPath, entry.name);
    if (entry.parentPath === stage) {
      const replacement = "_" + entry.name.slice(1);
      if (
        entries.some(
          (other) => other.parentPath === stage && other.name === replacement,
        )
      )
        throw new Error("Conflicting starter file: " + replacement);
      await rename(path, join(stage, replacement));
    } else {
      console.warn(
        `removed ${relative(stage, path)}: npm drops it and vp create only restores dotfiles at the template root`,
      );
      await rm(path);
    }
  }
}

if (import.meta.main) {
  /**
   * The template bundled as `library`, as a degit spec pinned to a commit.
   *
   * It lives in `package.json` so every published version records which
   * template commit it bundles. Pinned rather than fetched from `main` so a
   * template change shows up as a diff; Renovate bumps it when the template's
   * `main` moves (see `renovate.json`).
   */
  const { templateSource } = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ) as { templateSource: string };

  if (!/^[\w-]+\/[\w-][\w.-]*#[0-9a-f]{40}$/.test(templateSource)) {
    throw new Error(
      `package.json templateSource must be pinned to a full commit hash, got "${templateSource}"`,
    );
  }

  const dist = fileURLToPath(new URL("../dist", import.meta.url));
  const dest = join(dist, "templates/library");
  const stage = await mkdtemp(join(tmpdir(), "sveb-template-"));

  try {
    await degit(templateSource).clone(stage);

    // This patch can also be applied directly in the upstream template repo.
    // Remove it with this block once the refreshed starter is pinned here.
    // A new pin must never silently discard the dependency fixes.
    const revision = templateSource.split("#")[1];
    const patch = fileURLToPath(
      new URL(`../patches/${revision}.patch`, import.meta.url),
    );
    execFileSync("git", ["apply", "--no-index", patch], { cwd: stage });

    await prepareTemplate(stage);
    await rm(dist, { recursive: true, force: true });
    await cp(stage, dest, { recursive: true });
    console.log(
      `bundled ${templateSource} into ${relative(process.cwd(), dest)}`,
    );
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

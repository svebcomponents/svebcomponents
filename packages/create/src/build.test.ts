import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { prepareTemplate } from "./build.js";

// these run against the build output — `turbo test` builds first
const root = fileURLToPath(new URL("..", import.meta.url));

type TemplateEntry = { name: string; template: string };
const { createConfig } = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
) as { createConfig: { templates: TemplateEntry[] } };

/** What `npm publish` would put in the tarball — what `vp create` downloads. */
const packedFiles = (
  JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json"], {
      cwd: root,
      encoding: "utf8",
    }),
  ) as [{ files: { path: string }[] }]
)[0].files.map((file) => file.path);

describe.each(createConfig.templates)("template $name", ({ template }) => {
  const templateDir = template.replace(/^\.\//, "");

  test("is published", () => {
    expect(packedFiles).toContain(`${templateDir}/package.json`);
  });

  test("ships the starter lockfile and the SvelteKit 3 configuration together", () => {
    for (const path of [
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "apps/svelte-kit/vite.config.ts",
      "apps/svelte-kit/src/hooks.server.ts",
      "components/example-component/tsconfig.json",
    ]) {
      expect(packedFiles).toContain(`${templateDir}/${path}`);
    }
    expect(packedFiles).not.toContain(
      `${templateDir}/apps/svelte-kit/svelte.config.js`,
    );
  });

  test("ships root dotfiles under the names vp create restores", () => {
    expect(packedFiles).toContain(`${templateDir}/_gitignore`);
    expect(packedFiles).toContain(`${templateDir}/_npmrc`);
  });

  test("contains no dotfiles npm would drop", () => {
    const dropped = readdirSync(join(root, templateDir), { recursive: true })
      .map(String)
      .filter((path) => /(^|[\\/])\.(gitignore|npmrc)$/.test(path));
    expect(dropped).toEqual([]);
  });
});

test("the manifest points at existing templates", () => {
  for (const { template } of createConfig.templates) {
    expect(existsSync(join(root, template))).toBe(true);
  }
});

const stageStarter = async () => {
  const stage = await mkdtemp(join(tmpdir(), "sveb-stage-test-"));
  await writeFile(join(stage, ".npmrc"), "config");
  await mkdir(join(stage, "nested"));
  return stage;
};

test("moves root dotfiles and drops unsupported nested copies", async ({
  onTestFinished,
}) => {
  const stage = await stageStarter();
  onTestFinished(() => rm(stage, { recursive: true, force: true }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => {
    warn.mockRestore();
  });
  await writeFile(join(stage, "nested/.gitignore"), "dist");
  await prepareTemplate(stage);
  expect(await readFile(join(stage, "_npmrc"), "utf8")).toBe("config");
  expect(existsSync(join(stage, "nested/.gitignore"))).toBe(false);
  expect(warn).toHaveBeenCalledOnce();
});

test("rejects colliding dotfile replacements without overwriting them", async ({
  onTestFinished,
}) => {
  const stage = await stageStarter();
  onTestFinished(() => rm(stage, { recursive: true, force: true }));
  await writeFile(join(stage, "_npmrc"), "preserve");
  await expect(prepareTemplate(stage)).rejects.toThrow(
    "Conflicting starter file",
  );
  expect(await readFile(join(stage, "_npmrc"), "utf8")).toBe("preserve");
});

test("rejects links before changing the starter", async ({
  onTestFinished,
}) => {
  const stage = await stageStarter();
  onTestFinished(() => rm(stage, { recursive: true, force: true }));
  await symlink(join(stage, "nested"), join(stage, "alias"), "junction");
  await expect(prepareTemplate(stage)).rejects.toThrow("symlink");
  expect(await readFile(join(stage, ".npmrc"), "utf8")).toBe("config");
});

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanOutputDirectories } from "./outputs.js";
import { defineConfig } from "./index.js";

let workspace: string;

beforeEach(async () => {
  workspace = await fs.mkdtemp(path.join(os.tmpdir(), "sveb-output-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(workspace, { recursive: true, force: true });
});

it.each([
  "",
  ".",
  "..",
  "lib/..",
  "../outside",
  "src",
  "node_modules/lib",
  ".git",
  "components",
])(
  "validates the entire plan before removing anything (%s)",
  async (outDir) => {
    const remove = vi.spyOn(fs, "rm").mockResolvedValue();
    await expect(
      cleanOutputDirectories(workspace, [
        { outDir: "dist", entry: "components/button.svelte" },
        { outDir, entry: "src/other.svelte" },
      ]),
    ).rejects.toThrow(/refusing to clean/);
    expect(remove).not.toHaveBeenCalled();
  },
);

it("rejects a tsdown cwd different from the directory being cleaned", async () => {
  const remove = vi.spyOn(fs, "rm").mockResolvedValue();
  await expect(
    cleanOutputDirectories(workspace, [
      { cwd: "nested", outDir: "dist", entry: "src/Widget.svelte" },
    ]),
  ).rejects.toThrow(/cwd must match/);
  expect(remove).not.toHaveBeenCalled();
});

it("protects the real target of a linked input", async () => {
  const source = path.join(workspace, "dist", "Widget.svelte");
  await fs.mkdir(path.dirname(source));
  await fs.writeFile(source, "<p>widget</p>");
  await fs.symlink(
    path.dirname(source),
    path.join(workspace, "components"),
    "junction",
  );
  await expect(
    cleanOutputDirectories(workspace, [
      { entry: "components/Widget.svelte", outDir: "dist" },
    ]),
  ).rejects.toThrow(/refusing to clean/);
  expect(await fs.readFile(source, "utf8")).toBe("<p>widget</p>");
});

it("does not follow a symlink ancestor of the output", async () => {
  const sources = path.join(workspace, "src");
  await fs.mkdir(path.join(sources, "client"), { recursive: true });
  await fs.symlink(sources, path.join(workspace, "dist"), "junction");
  await expect(
    cleanOutputDirectories(workspace, [{ outDir: "dist/client" }]),
  ).rejects.toThrow(/symlink/);
  await expect(
    fs.access(path.join(sources, "client")),
  ).resolves.toBeUndefined();
});

it("refuses to delete an existing file used as an output directory", async () => {
  await fs.writeFile(path.join(workspace, "package.json"), "{}");
  await expect(
    cleanOutputDirectories(workspace, [{ outDir: "package.json" }]),
  ).rejects.toThrow(/symlink or file/);
});

it("cleans shared and nested outputs once, preserving sibling directories", async () => {
  for (const dir of ["client/nested", "server"]) {
    await fs.mkdir(path.join(workspace, "dist", dir), { recursive: true });
  }
  const remove = vi.spyOn(fs, "rm");
  await cleanOutputDirectories(workspace, [
    { outDir: "dist/client/nested" },
    { outDir: "dist/client" },
    { outDir: "./dist/client/" },
  ]);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(await fs.readdir(path.join(workspace, "dist"))).toEqual(["server"]);
});

it("rejects colliding component and generated renderer names", async () => {
  await expect(
    cleanOutputDirectories(
      workspace,
      defineConfig({ entry: "src/ssr.svelte" }),
    ),
  ).rejects.toThrow(/conflicting build output/);
});

it("rejects two components targeting the same renderer", async () => {
  await expect(
    cleanOutputDirectories(workspace, [
      ...defineConfig({ entry: "src/Table.svelte", hydratable: false }),
      ...defineConfig({ entry: "src/Chart.svelte", hydratable: false }),
    ]),
  ).rejects.toThrow(/conflicting build output/);
});

it("keeps the previous build when the default example component is absent", async () => {
  const dist = path.join(workspace, "dist/client");
  await fs.mkdir(dist, { recursive: true });
  const previous = path.join(dist, "previous.js");
  await fs.writeFile(previous, "last build");
  await expect(
    cleanOutputDirectories(workspace, defineConfig()),
  ).rejects.toThrow(/missing entry.*ExampleComponent/);
  expect(await fs.readFile(previous, "utf8")).toBe("last build");
});

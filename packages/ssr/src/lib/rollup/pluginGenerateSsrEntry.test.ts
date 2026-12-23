import {
  expect,
  test,
  describe,
  vi,
  beforeEach,
  type MockedFunction,
} from "vitest";
import { pluginGenerateSsrEntry } from "./pluginGenerateSsrEntry";
import type {
  FunctionPluginHooks,
  NormalizedOutputOptions,
  OutputBundle,
  PluginContext,
} from "rolldown";
import fs from "fs/promises";
import path from "node:path";

vi.mock("fs/promises");

const mockFs = fs as unknown as {
  writeFile: MockedFunction<typeof fs.writeFile>;
};

const outputBundle: OutputBundle = {} as OutputBundle;

describe("pluginGenerateSsrEntry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFs.writeFile.mockResolvedValue();
  });

  test.each([
    "",
    ".",
    "..",
    "../renderer",
    "/renderer",
    "a\\renderer",
    "C:renderer",
  ])("rejects an SSR entry that is not a basename (%s)", (entryFileName) => {
    expect(() => pluginGenerateSsrEntry({ entryFileName })).toThrow(/basename/);
  });

  test("quotes all import specifiers as JavaScript strings", async () => {
    const paths = {
      clientImportPath: "../client/it's.js",
      serverImportPath: './quote".js',
      hydrationHostImportPath: "./line\nbreak.js",
      prepareImportPath: "./back\\slash.js",
    };
    const plugin = pluginGenerateSsrEntry(paths) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    await plugin.writeBundle.call(
      {} as PluginContext,
      { dir: "dist/server" } as NormalizedOutputOptions,
      outputBundle,
    );
    const code = String(mockFs.writeFile.mock.calls[0]?.[1]);
    for (const specifier of Object.values(paths)) {
      expect(code).toContain(JSON.stringify(specifier));
    }
  });

  test("returns plugin with correct name", () => {
    const plugin = pluginGenerateSsrEntry({});
    expect(plugin.name).toBe("svebcomponents:generate-ssr-entry");
  });

  test("generates SSR entry files with default import paths", async () => {
    const plugin = pluginGenerateSsrEntry({}) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = {
      error: vi.fn(),
    } as unknown as PluginContext;

    const outputOptions: NormalizedOutputOptions = {
      dir: "dist/server",
    } as NormalizedOutputOptions;

    await plugin.writeBundle.call(mockContext, outputOptions, outputBundle);

    expect(mockFs.writeFile).toHaveBeenCalledTimes(2);

    // Check JS file generation
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining('import ServerSvelteComponent from "./index.js"'),
    );
    // The shim must be imported before anything can evaluate the client bundle
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining("import '@svebcomponents/ssr/shim'"),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.not.stringContaining("enableAsyncMode"),
    );
    // The client bundle must be imported dynamically (chunk-order safety)
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        'const ClientSvelteComponent = (await import("../client/index.js")).default',
      ),
    );

    // The generated renderer must forward the tagName to the base renderer
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining("constructor(tagName)"),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining("super(ServerSvelteComponent, ctor, tagName)"),
    );

    // The generated type declaration exposes the optional tagName parameter
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.d.ts")),
      expect.stringContaining("constructor(tagName?: string)"),
    );
  });

  test("enables Svelte async mode in an async component's generated entry", async () => {
    const plugin = pluginGenerateSsrEntry({
      enableAsyncMode: true,
    }) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = { error: vi.fn() } as unknown as PluginContext;

    await plugin.writeBundle.call(
      mockContext,
      { dir: "dist/server" } as NormalizedOutputOptions,
      outputBundle,
    );

    // The flag must be flipped through the package that owns the copy of
    // svelte `render()` runs on, not by loading svelte's flag module here
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        "import { SvelteCustomElementRenderer, enableAsyncMode } from '@svebcomponents/ssr'",
      ),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining("await enableAsyncMode();"),
    );
    // ...and before the client bundle the renderer goes on to construct
    const [, asyncEntry] = mockFs.writeFile.mock.calls.find(([file]) =>
      String(file).endsWith(path.normalize("dist/server/ssr.js")),
    )!;
    expect(String(asyncEntry).indexOf("await enableAsyncMode();")).toBeLessThan(
      String(asyncEntry).indexOf("const ClientSvelteComponent"),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        "https://github.com/svebcomponents/svebcomponents/issues/8",
      ),
    );
  });

  test("self-registers with ElementRendererRegistry when a tagName is provided", async () => {
    const plugin = pluginGenerateSsrEntry({
      tagName: "my-widget",
    }) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = { error: vi.fn() } as unknown as PluginContext;
    const outputOptions: NormalizedOutputOptions = {
      dir: "dist/server",
    } as NormalizedOutputOptions;

    await plugin.writeBundle.call(mockContext, outputOptions, outputBundle);

    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        "import { SvelteCustomElementRenderer, ElementRendererRegistry } from '@svebcomponents/ssr'",
      ),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        'ElementRendererRegistry.set("my-widget", ComponentSpecificSvelteCustomElementRenderer);',
      ),
    );
  });

  test("omits self-registration when no tagName is provided", async () => {
    const plugin = pluginGenerateSsrEntry({}) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = { error: vi.fn() } as unknown as PluginContext;
    const outputOptions: NormalizedOutputOptions = {
      dir: "dist/server",
    } as NormalizedOutputOptions;

    await plugin.writeBundle.call(mockContext, outputOptions, outputBundle);

    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        "import { SvelteCustomElementRenderer } from '@svebcomponents/ssr'",
      ),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.not.stringContaining("ElementRendererRegistry"),
    );
  });

  test("uses custom import paths when provided", async () => {
    const plugin = pluginGenerateSsrEntry({
      serverImportPath: "./custom-server.js",
      clientImportPath: "./custom-client.js",
    }) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };

    const mockContext = {
      error: vi.fn(),
    } as unknown as PluginContext;

    const outputOptions: NormalizedOutputOptions = {
      dir: "dist/test",
    } as NormalizedOutputOptions;

    await plugin.writeBundle.call(mockContext, outputOptions, outputBundle);

    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining(
        'import ServerSvelteComponent from "./custom-server.js"',
      ),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('await import("./custom-client.js")'),
    );
  });

  test("imports and passes an SSR preparation function when provided", async () => {
    const plugin = pluginGenerateSsrEntry({
      hydrationHostImportPath: "./hydration-host.js",
      prepareImportPath: "./index.ssr.js",
    }) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = { error: vi.fn() } as unknown as PluginContext;
    const outputOptions = {
      dir: "dist/server",
    } as NormalizedOutputOptions;

    await plugin.writeBundle.call(mockContext, outputOptions, outputBundle);

    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining('import prepare from "./index.ssr.js"'),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        "super(ServerSvelteComponent, ctor, tagName, HydrationHostComponent, prepare)",
      ),
    );
  });

  test("passes preparation without requiring a hydration host", async () => {
    const plugin = pluginGenerateSsrEntry({
      prepareImportPath: "./index.ssr.js",
    }) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = { error: vi.fn() } as unknown as PluginContext;

    await plugin.writeBundle.call(
      mockContext,
      { dir: "dist/server" } as NormalizedOutputOptions,
      outputBundle,
    );

    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.stringContaining(
        "super(ServerSvelteComponent, ctor, tagName, undefined, prepare)",
      ),
    );
  });

  test("uses a custom entry filename when provided", async () => {
    const plugin = pluginGenerateSsrEntry({
      entryFileName: "button-ssr",
    }) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };

    const mockContext = {
      error: vi.fn(),
    } as unknown as PluginContext;

    const outputOptions: NormalizedOutputOptions = {
      dir: "dist/server",
    } as NormalizedOutputOptions;

    await plugin.writeBundle.call(mockContext, outputOptions, outputBundle);

    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/button-ssr.js")),
      expect.any(String),
    );
    expect(mockFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/button-ssr.d.ts")),
      expect.any(String),
    );
    // must not fall back to the default filename that would collide
    expect(mockFs.writeFile).not.toHaveBeenCalledWith(
      expect.stringContaining(path.normalize("dist/server/ssr.js")),
      expect.any(String),
    );
  });

  test("throws error when no output directory is provided", async () => {
    const plugin = pluginGenerateSsrEntry({}) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = {
      error: (e: string) => {
        throw e;
      },
    } as PluginContext;

    const outputOptions: NormalizedOutputOptions =
      {} as NormalizedOutputOptions;

    await expect(async () =>
      plugin.writeBundle.call(mockContext, outputOptions, outputBundle),
    ).rejects.toThrowError(
      "generateSsrEntryPlugin requires an output directory (outputOptions.dir)",
    );
  });

  test("handles file write errors gracefully", async () => {
    const writeError = new Error("File write failed");
    mockFs.writeFile.mockRejectedValue(writeError);

    const plugin = pluginGenerateSsrEntry({}) as {
      writeBundle: FunctionPluginHooks["writeBundle"];
    };
    const mockContext = {
      error: (e: string) => {
        throw e;
      },
    } as PluginContext;

    const outputOptions: NormalizedOutputOptions = {
      dir: "dist/server",
    } as NormalizedOutputOptions;

    await expect(async () =>
      plugin.writeBundle.call(mockContext, outputOptions, outputBundle),
    ).rejects.toThrowError(
      "Failed to generate SSR entry file: File write failed",
    );
  });
});

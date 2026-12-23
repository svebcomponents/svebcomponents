`@svebcomponents/create` lets you scaffold a svebcomponents project with
[Vite+](https://viteplus.dev/guide/create). The package is in beta.

## Usage

```bash
vp create @svebcomponents:library
```

`library` is the
[svebcomponents template](https://github.com/svebcomponents/template): a pnpm
workspace with a Svelte custom element package and a SvelteKit app that
server-renders and hydrates it. Pass `--directory` to choose the target folder.

`vp create @svebcomponents` opens a picker instead. Non-interactive runs need
the template name.

## How the template is bundled

The package bundles a pinned commit of the template repository, recorded in
the `templateSource` field of its `package.json`. Check which template commit a
published version contains with:

```bash
npm view @svebcomponents/create templateSource
```

This checkout applies a [dependency and SvelteKit migration patch](https://github.com/svebcomponents/svebcomponents/blob/main/packages/create/patches/054b100d501368abe586c9d4726c4b4f86043619.patch)
to that revision while building the template. Building from source needs Git
and Node 24. Scaffolding a project uses the files already in the package.

To update the pin, apply the patch in the template repository with `git apply`
and check the frozen install, dependency audit, build, types and browser tests.
Once the template contains these changes, remove the patch and the corresponding
step in `src/build.ts` in the same change as the new pin.

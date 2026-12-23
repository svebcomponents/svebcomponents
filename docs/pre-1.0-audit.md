# svebcomponents pre-1.0 audit

This report covers the combined audit changes against `162cab1`. I recommend
a beta release before 1.0. The workspace checks pass. Two issues are still
visible to someone installing the packages from npm.

## Release decisions

1. **High priority, transitive dependency.** A clean npm install of the packed
   build, SSR, auto-options and utils packages with Svelte 5.63.0 resolves
   `parse5@7.3.0` through Lit SSR 4.1.0 and `@parse5/tools`. npm flags five
   packages for [one denial-of-service advisory](https://github.com/advisories/GHSA-wp8c-jm64-5g84).
   The default server entry now imports only Lit's renderer and result modules.
   A [fresh-process test](../e2e/ssr/test/server/isolatedImportSafety.test.ts)
   checks that it does not load the parser. Other Lit template rendering can
   still use it. Prefer an upstream release that accepts the patched parser
   before declaring stable support. Repeat the consumer audit without overrides.
2. **TypeScript configuration API.** The generated browser and server
   declarations passed strict NodeNext checks with `skipLibCheck: false`.
   Importing `defineConfig` from the build package also pulls in
   `tsdown@0.22.14` declarations that reference optional peers, including
   `@volar/typescript`, `@tsdown/css` and `publint`. A minimal consumer
   fails that check. The workspace skips library checking. Keep the public
   `UserConfig[]` return type and retest after upgrading the bundler. Avoid
   publishing ambient stubs for another package's types.

### Tested npm workaround

This repository's overrides apply only here. For an npm app that needs the
parser fix now, merge the following into the root `package.json`, reinstall,
check the lockfile and run the app's rendering tests. These overrides cross
a major-version boundary. They cleared the isolated npm audit and passed the
tested SSR and browser paths.

```json
{
  "overrides": {
    "@lit-labs/ssr": { "parse5": "8.1.1" },
    "@parse5/tools": { "parse5": "8.1.1" }
  }
}
```

## Findings addressed across the audit PRs

| Priority | Area                                                                        | Reproduction or consequence                                                                                                            | Change                                                                                                                                                                                         |
| -------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | [CLI cleanup](../packages/build/src/outputs.ts)                             | An SSR export such as `./ssr.js` could select the package root for recursive deletion. A linked parent could redirect cleanup.         | Validate every path before deleting any output. Reject linked paths, source overlap, missing literal inputs, incompatible working directories and collisions. Replace the manifest atomically. |
| High     | [Server output](../packages/ssr/src/lib/runtime/renderCustomElement.ts)     | Escaping values alone left executable attribute names, raw HTML setters and prototype keys in some host paths.                         | Validate names, omit string inline handlers and raw HTML setters, keep listener functions and protect host prop bags. Validate slot attributes independently.                                  |
| High     | [SSR imports](../packages/build/src/pluginGuardSvelteDomInit.ts)            | With Svelte 5.59 and later, a generated browser entry could access `window` on import in Node.                                         | Guard eager browser initialization and preserve synchronous browser setup. Test generated entries in fresh Node processes.                                                                     |
| High     | [Hydration](../packages/ssr/src/lib/hydration/hydratable.ts)                | A cyclic prop could lose other data. Lookalike scripts, malformed JSON and writes before upgrade could produce incorrect state.        | Serialize values independently, escape the script payload, consume only the final direct payload, preserve live property values and recover from failed JSON conversion.                       |
| Medium   | [Rendering](../packages/ssr/src/lib/runtime/svelteCustomElementRenderer.ts) | Probing a lazy result before awaiting it could render twice. Sync fallback could leave a rejected promise unobserved.                  | Pass the host's render mode through Lit, preserve real exceptions and handle pending work on sync fallback. Restore slot fallback content and reflection behavior.                             |
| Medium   | [Inference](../packages/auto-options/src/inferProps.ts)                     | Circular type declarations, partial overrides, quoted properties and scriptless components exposed crashes or wrong generated options. | Guard recursion, merge converter settings per field, escape generated source and compile the fixtures.                                                                                         |
| Medium   | [Public types](../packages/build/src/elementTypes.ts)                       | Consumers saw a constructor on the default export, inaccessible local types and incorrect type-only re-exports.                        | Type the actual `.element` constructor, reuse public interfaces, preserve multiline type literals and discover runtime exports through syntax trees.                                           |
| Medium   | Host adapters                                                               | Rewrites could damage Unicode markup or SVG content. Spread props could replace the tag. React refs could enter preparation hooks.     | Respect source offsets, namespaces, queries and tag precedence. Separate JSX metadata and keep refs on the browser host. Exercise actual Astro and Vue setup and React server runtimes.        |
| Medium   | [Packaging](../scripts/check-packages.mjs)                                  | The initial archives contained 15 obsolete React files, 76 maps with missing sources and an undeclared public type dependency.         | Clean compiler output, omit unusable maps, declare `@types/estree` and check packed files in CI. Publishing now waits for the full verification job.                                           |

## Upgrading

- Use Node 24 for development. The CLI requires `^22.18.0 || >=24.11.0`.
  Building this repository also needs Astro's Node floor of 22.23.4 on 22.x.
  Build and SSR require Svelte `^5.55.7`, the first release with
  [this SSR attribute fix](https://github.com/advisories/GHSA-pr6f-5x2q-rwfp).
  The bundler and hydration extension use Svelte internals. Retest both ends
  of the supported range when updating Svelte.
- Export concrete SSR files under `./dist/`. Use dedicated package-local
  output directories. Construct a generated element with `new Component.element()`.
- Use known prop names and function listeners. String names beginning with
  `on` and longer than two characters are reserved, including `online`.
  Avoid spreading request data. Treat every prepared prop as public, even if
  the component never displays it. The library trusts component markup,
  renderer HTML and build plugins. Validate URLs and CSS in the application.
- The [starter patch](../packages/create/patches/054b100d501368abe586c9d4726c4b4f86043619.patch)
  targets one pinned template revision. It migrates the example to SvelteKit 3
  and updates its independent lockfile. Apply it in the template repository
  before moving the pin, then remove the build-time patch. Direct clones of
  that upstream commit still use the old dependencies.

## Verification

| Check                 | Result                                                                                                                                                                                                                                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace             | Node 24.22.1 and pnpm 11.17.0 on macOS. Frozen install and peer checks passed. All 60 Turbo tasks passed uncached.                                                                                                                                                                        |
| Tests                 | 663 Vitest tests in 62 files, up from 496 in 56 files. Two additional documentation link tests passed.                                                                                                                                                                                    |
| Package archives      | Eight archives, 22 export paths, 48 targets and 256 JS or declaration imports inspected. No stale files, unresolved targets or undeclared imports found in the final check.                                                                                                               |
| Independent consumers | Node 22.18.0 and 24.22.1 with Svelte 5.63.0 passed CLI, sync and async SSR, sync fallback and strict generated declarations. Separate Svelte 5.55.7 and 5.63.0 checks exercised Chromium hydration, node reuse and updates.                                                               |
| Dependencies          | Workspace audit went from 131 entries, including seven critical, to zero. Twelve baseline production advisories had a path through a public package. Starter audit went from 49 entries, including two critical, to zero. These counts include tooling and reflect the audited lockfiles. |
| Starter and docs      | The staged starter matched the tested copy. Frozen install, build, type checks, lint and two Playwright tests passed. The docs built 38 pages. Navigation, anchors, headings and asset links passed inspection.                                                                           |

Before the final pre-upgrade property-clearing fix, Vitest V8 measured
**315 of 336 functions**, **1,536 of 1,709 lines** and **1,239 of 1,462 branches**
in package TypeScript unit runs. The denominator
includes unimported source files and excludes declarations, tests and fixtures.
The 21 functions without a unit hit were in browser hydration (15), the build
CLI (4), the Vue client wrapper (1) and the async mode switch (1). Separate
integration tests exercise these areas. Their browser and subprocess execution
is outside those counters. This measurement excludes Svelte templates.

Browser automation used Chromium. Safari, Firefox, Windows, the full peer
version matrix and live npm publication remain unverified. Slotted elements
still mount on upgrade. Legacy dispatcher events still have limitations on the
hydration path. This review cannot establish the absence of vulnerabilities.

### Repeat the release checks

```sh
pnpm install --frozen-lockfile
pnpm peers check
pnpm audit
pnpm --filter @svebcomponents/e2e.basic exec playwright install chromium
CI=true pnpm exec turbo run build check lint test --force --concurrency=4
pnpm check:packages
(cd packages/create/dist/templates/library && pnpm audit)
```

Recheck the [workspace overrides](../pnpm-workspace.yaml) when updating
Lit, css-select, SVGO and Starlight. Two parser overrides address Lit's old
range, two update CSS parsing dependencies, and the MDX pin keeps Starlight's
Markdown peers compatible. Remove each when the upstream ranges allow it.

---
"@svebcomponents/auto-options": patch
"@svebcomponents/build": minor
"@svebcomponents/ssr": minor
"@svebcomponents/ssr-astro": minor
"@svebcomponents/ssr-react": minor
"@svebcomponents/ssr-vue": minor
---

Require Svelte 5.55.7 or later on the 5.x line for builds and SSR. The CLI requires Node 22.18 or later on the 22.x line, or Node 24.11 and above. Guard eager Svelte DOM initialization on server imports, support Astro 7 alongside Astro 5 and declare the ESTree types used by auto-options.

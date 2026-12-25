---
"@svebcomponents/ssr": minor
"@svebcomponents/ssr-astro": minor
"@svebcomponents/ssr-react": minor
"@svebcomponents/ssr-vue": minor
"@svebcomponents/utils": minor
---

Avoid rendering async components twice, handle synchronous fallback and serialize rich properties independently. Filter raw HTML setters, prototype keys and string values for browser event handler attributes such as `onclick` while keeping props like `online` or `once`. Pass event listeners as functions. Keep the Lit template parser out of the default server import.

// Vite compiles .astro imports into factories for the container API.
declare module "*.astro" {
  import type { experimental_AstroContainer as AstroContainer } from "astro/container";
  const component: Parameters<AstroContainer["renderToString"]>[0];
  export default component;
}

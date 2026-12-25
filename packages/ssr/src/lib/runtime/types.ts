import type { ElementRenderer } from "@lit-labs/ssr";

export interface ElementRendererCtor {
  new (tagName: string): ElementRenderer;
}

// Vite loads the generated hydration fixtures as raw HTML strings.
declare module "*.html?raw" {
  const html: string;
  export default html;
}

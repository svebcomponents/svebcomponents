import { afterEach, test, expect, assert } from "vitest";
import "../../dist/client/index.js";

afterEach(() => {
  document.body.replaceChildren();
});

interface Props {
  title: string;
  count?: number;
  enabled?: boolean;
}

// Strongly coupled to the component implementation @index.svelte
const checkRenderResult = async (component: Element, props: Props) => {
  // Svelte built web components wait a microtask before rendering
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(component);

  const shadowRoot = component.shadowRoot;
  expect(shadowRoot).not.toBeNull();
  assert(shadowRoot);

  const h1 = shadowRoot.querySelector("h1");
  assert(h1);
  expect(h1.textContent).toBe(props.title);

  const count = shadowRoot.querySelector("#count");
  assert(count);
  expect(count.textContent).toBe(`Count: number-${props.count ?? 0}`);

  const enabled = shadowRoot.querySelector("#enabled");
  assert(enabled);
  expect(enabled.textContent).toBe(`Enabled: boolean-${props.enabled}`);
};

test("web component renders correctly in the browser", async () => {
  const props = {
    title: "Browser Test",
    count: 42,
    enabled: true,
  };
  document.body.innerHTML = `<simple-component title="${props.title}" data-count="${props.count}" ${props.enabled ? "enabled" : ""}></simple-component>`;

  await customElements.whenDefined("simple-component");
  const component = document.querySelector("simple-component");
  assert(component);

  await checkRenderResult(component, props);
});

test("web component updates on attribute change", async () => {
  const props = {
    title: "Browser Test",
    count: 42,
    enabled: true,
  };
  document.body.innerHTML = `<simple-component title="${props.title}" data-count="${props.count}" ${props.enabled ? "enabled" : ""}></simple-component>`;

  await customElements.whenDefined("simple-component");
  const component = document.querySelector("simple-component");
  assert(component);

  await checkRenderResult(component, props);

  // Update the component's attributes
  const updatedProps = {
    title: "Updated Title",
    count: 100,
    enabled: false,
  };
  component.setAttribute("title", updatedProps.title);
  component.setAttribute("data-count", updatedProps.count.toString());
  component.removeAttribute("enabled");
  await checkRenderResult(component, updatedProps);
});

test("partial options retain inferred conversion and reflection defaults", async () => {
  const component = document.createElement("simple-component");
  component.setAttribute("title", "List");
  component.setAttribute("data-count", "3");
  component.setAttribute("items", '["one","two"]');
  document.body.append(component);
  await checkRenderResult(component, { title: "List", count: 3, enabled: true });
  const items = component.shadowRoot?.querySelector("#items");
  assert(items);
  expect(items.textContent).toBe("one, two");

  Object.assign(component, { count: 4, items: ["three"] });
  await checkRenderResult(component, { title: "List", count: 4, enabled: true });
  expect(items.textContent).toBe("three");
  expect(component.getAttribute("data-count")).toBe("4");
  expect(component.hasAttribute("count")).toBe(false);
  expect(component.getAttribute("items")).toBe('["one","two"]');
});

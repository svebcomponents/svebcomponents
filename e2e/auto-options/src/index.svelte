<svelte:options
  customElement={{
    tag: "simple-component",
    props: { count: { attribute: "data-count" }, items: { reflect: false } },
  }}
/>

<script lang="ts">
  interface Props {
    title: string;
    count?: number;
    enabled?: boolean;
    items?: readonly string[];
  }

  let { title, count = 0, enabled = true, items = [] }: Props = $props();
</script>

<div>
  <h1>{title}</h1>
  <p id="count">Count: {typeof count}-{count}</p>
  <p id="enabled">Enabled: {typeof enabled}-{enabled}</p>
  <p id="items">{items.join(", ")}</p>
</div>

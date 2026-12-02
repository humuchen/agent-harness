<!--
  ReactRoot：Svelte → React 通用挂载器
  ---------------------------------------------------------------
  在 Svelte 组件内挂载任意 React 元素（glisse 全家桶）。
  - createRoot 挂载（React 19 API），element 变化时增量 render；
  - host 容器 display:contents，不参与布局，由 React 组件自身决定盒子；
  - 无 JSX：调用侧用 createElement 组树，vite 零插件配置。

  注意：element 每次 $derived 重算都会产生新的 ReactElement 引用，
  React 对同类型元素做 reconcile，不会卸载重建，开销可接受。
-->
<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { createRoot, type Root } from 'react-dom/client';
  import type { ReactElement } from 'react';

  let { element }: { element: ReactElement } = $props();

  let host = $state<HTMLDivElement>();
  let root: Root | undefined;
  let rendered: ReactElement | undefined;

  onMount(() => {
    if (!host) return;
    root = createRoot(host);
    root.render(element);
    rendered = element;
  });

  // element 引用变化 → 重渲染（React 端 reconcile）
  $effect(() => {
    const el = element;
    if (root && el && el !== rendered) {
      root.render(el);
      rendered = el;
    }
  });

  onDestroy(() => {
    root?.unmount();
    root = undefined;
  });
</script>

<div bind:this={host} class="gl-react-host"></div>

<style>
  /* React 组件的自有盒子直接参与外层布局，host 不产生多余包裹 */
  .gl-react-host {
    display: contents;
  }
</style>

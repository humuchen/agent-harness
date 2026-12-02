<!--
  GlComp：glisse 控件通用桥（无复杂 children 的组件全部走这里）
  ---------------------------------------------------------------
  用法（Svelte 模板内）：
    <GlComp comp={glisse.Button} rest={{ variant: 'filled', onclick }} text="确定" />
    <GlComp comp={glisse.Input} rest={{ value, onValueChange: (v) => value = v }} />
    <GlComp comp={glisse.Select} rest={{ items, value, onValueChange }} />

  - text：string children（Button/ModalClose 等的标签）；string 是合法
    ReactNode，直接作为 createElement 第三参传入。
  - rest：其余 props 原样透传（含 onclick/onValueChange/onCheckedChange
    等回调与 value/checked 受控值）。React 19 对 onclick/onchange 等采用
    原生透传，无需合成事件适配。
  - 受控模式：value 来自 Svelte state，回调写回 state —— 标准受控桥。
-->
<script lang="ts">
  import { createElement, type ComponentType, type ReactElement } from 'react';
  import ReactRoot from './react-root.svelte';

  let {
    comp,
    rest = {},
    text
  }: {
    comp: ComponentType<Record<string, unknown>>;
    rest?: Record<string, unknown>;
    text?: string;
  } = $props();  // Svelte 的 class 属性 → React 的 className；小写事件名（onclick 等）
  // → camelCase（React 19 对标准 DOM 元素只识别 camelCase 事件 prop）。
  const reactProps = $derived((() => {
    const { class: cls, ...others } = rest as Record<string, unknown> & {
      class?: string;
    };
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(others)) {
      const m = /^on([a-z])(.*)$/.exec(k);
      out[m ? `on${m[1].toUpperCase()}${m[2]}` : k] = v;
    }
    return cls === undefined ? out : { ...out, className: cls };
  })());

  const element: ReactElement = $derived(
    createElement(comp, reactProps, text)
  );
</script>

<ReactRoot {element} />

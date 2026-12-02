<!--
  GlGlass：glisse <Glass> 材质容器的 Svelte 桥（背景层方案）
  ================================================================
  架构：React Glass 作为「绝对定位的材质背景层」（WebGL 折射 + frost +
  rim 高光），Svelte children 在「内容层」正常流式布局、覆盖其上。

  与 DOM 移动法（gl-host.svelte）相比的优势：
  - 零 DOM 移动：Svelte 内容不搬动，事件/绑定/生命周期完全无侵入；
  - React 树只含 Glass 自身，无 SlotBridge，调度时序与框架无关；
  - Glass 设 pointer-events:none —— 纯材质层，不拦截任何交互。

  适用：玻璃卡片、面板底衬、KPI 容器等「材质 + 内容」组合。
  结构性容器（需要在 React 组件内部参与布局/滚动的内容，如
  Sidebar/Dialog/Sheet）仍用 gl-host.svelte 的 children 搬移桥。

  用法：
    <GlGlass variant="regular" class="card-glass">
      <div>任意 Svelte 内容</div>
    </GlGlass>
-->
<script lang="ts">
  import { createElement, type CSSProperties } from 'react';
  import { Glass } from 'glisse';
  import ReactRoot from './react-root.svelte';

  let {
    variant,
    interactive,
    tint,
    class: cls,
    contentClass,
    style,
    children
  }: {
    variant?: 'regular' | 'clear';
    interactive?: boolean;
    tint?: string;
    /** 附加到包装容器（决定尺寸/圆角/裁剪）。 */
    class?: string;
    /** 附加到内容层。 */
    contentClass?: string;
    style?: CSSProperties;
    children?: import('svelte').Snippet;
  } = $props();

  const glassElement = $derived(
    createElement(Glass, {
      variant,
      interactive,
      tint,
      className: 'gl-glass-bg',
      style: { pointerEvents: 'none' } as CSSProperties,
      'aria-hidden': true
    })
  );
  /** style 对象转内联字符串（模板 style 属性）。 */
  function css(s: CSSProperties): string {
    return Object.entries(s)
      .map(([k, v]) => k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()) + ':' + v)
      .join(';');
  }
</script>

<div class="gl-glass-wrap {cls ?? ''}" style={style ? css(style) : undefined}>
  <ReactRoot element={glassElement} />
  <div class="gl-glass-content {contentClass ?? ''}">
    {@render children?.()}
  </div>
</div>



<style>
  .gl-glass-wrap {
    position: relative;
  }
  /* React Glass 层：铺满包装容器，纯装饰（不拦截交互、不参与布局） */
  .gl-glass-wrap :global(.gl-glass-bg) {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  /* 内容层：正常流式布局，覆盖在玻璃之上 */
  .gl-glass-content {
    position: relative;
  }
</style>

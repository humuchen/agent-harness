<!--
  GlHost：glisse 任意 React 组件的 Svelte 桥（控件 + 容器通吃）
  ================================================================
  两种形态：
  1) text（string children）：
     <GlHost comp={glisse.Button} rest={{ variant:'filled' }} text="确定" />
  2) Svelte children（任意内容住进 React 组件内部，如 Glass / Sidebar / Dialog）：
     <GlHost comp={glisse.Glass} rest={{ variant:'regular' }}>
       <div>任意 Svelte 模板内容</div>
     </GlHost>

  children 桥原理（DOM 移动法）：
  - Svelte children 渲染进隐藏的 slotHost div（DOM 归 Svelte 管，
    {#if}/{#each} 响应式更新照常）；
  - React 侧 SlotBridge 在每次 commit 后把 slotHost 整体 appendChild
    到 React 组件内部的挂载点。DOM 节点移动不丢失事件监听与绑定；
  - SlotBridge 为模块级组件（类型稳定，React 不因类型变化重建子树），
    实例状态经 getHost getter 传入。

  React 19 对 onclick/onchange/onValueChange 等回调与受控 props 原样
  透传 —— 双向绑定由调用侧用受控模式完成（value 来自 Svelte state，
  回调写回 state）。
-->
<script lang="ts">
  import {
    createElement,
    useEffect,
    useRef,
    type ComponentType,
    type CSSProperties,
    type ReactElement
  } from 'react';
  import ReactRoot from './react-root.svelte';

  let {
    comp,
    rest = {},
    text,
    prepend,
    /** 挂到 SlotBridge 桥接 div 上的类（默认 contents 不参与布局；
        传 `.lg-sidebar-inset` 等布局类时桥接 div 成为官方布局容器）。 */
    slotClass,
    /** 附加到 React 根元素的类（Svelte 的 class 属性——必须显式声明，
        否则 Svelte 5 会丢弃未声明的组件属性）。 */
    class: cls,
    children
  }: {
    comp: ComponentType<Record<string, unknown>>;
    rest?: Record<string, unknown>;
    text?: string;
    /** 排在 Svelte children 桥之前的 React 子元素（如纯 React 组装的子树）。 */
    prepend?: ReactElement[];
    slotClass?: string;
    class?: string;
    children?: import('svelte').Snippet;
  } = $props();

  let slotHost = $state<HTMLDivElement>();
  const hostGetter = (): HTMLDivElement | undefined => slotHost;

  /**
   * React 内部桥：把 Svelte 渲染的 slotHost 搬进当前挂载点。
   * 用 MutationObserver 持续守卫——React 的 reconcile / glisse 的折射
   * hook 在任何调度窗口重建内部结构时，slotHost 一旦被移出立即放回
   * （observer 回调在微任务执行，同一帧内恢复，肉眼不可见）。
   */
  function SlotBridge({
    getHost,
    bridgeClass
  }: {
    getHost: () => HTMLDivElement | undefined;
    bridgeClass?: string;
  }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const host = ref.current;
      const src = getHost();
      if (!host || !src) return;
      const place = () => {
        if (src.parentElement !== host) {
          host.appendChild(src);
          src.hidden = false;
        }
      };
      place();
      // 守卫 1：host 的 childList（React 重建内部结构）
      // 守卫 2：src 现父级的 childList（被外层容器移除）
      const mo = new MutationObserver(place);
      mo.observe(host, { childList: true });
      if (src.parentElement && src.parentElement !== host) {
        mo.observe(src.parentElement, { childList: true });
      }
      return () => mo.disconnect();
    });
    return createElement('div', {
      key: 'ah-slot',
      ref,
      className: bridgeClass ?? 'gl-slot-bridge',
      style: (bridgeClass ? undefined : { display: 'contents' }) as CSSProperties | undefined
    });
  }

  // Svelte 的 class 属性 → React 的 className；小写事件名（onclick 等）
  // → camelCase（React 19 对标准 DOM 元素只识别 camelCase 事件 prop，
  // 小写 on* 仅用于 custom elements 事件透传）。
  function normalizeProps(
    rest: Record<string, unknown> & { class?: string }
  ): Record<string, unknown> {
    const { class: cls, ...others } = rest;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(others)) {
      const m = /^on([a-z])(.*)$/.exec(k);
      out[m ? `on${m[1].toUpperCase()}${m[2]}` : k] = v;
    }
    return cls === undefined ? out : { ...out, className: cls };
  }

  const reactProps = $derived(
    normalizeProps({
      ...(rest as Record<string, unknown> & { class?: string }),
      // 显式 class prop 优先级更高（覆盖 rest.class）
      ...(cls !== undefined ? { class: cls } : {})
    } as Record<string, unknown> & { class?: string })
  );

  // prepend 中的元素也可能由调用侧手动 createElement（不经 reactProps）——
  // 统一做事件名/className 归一化，避免小写 onclick 落到 DOM。
  const normalizedPrepend: ReactElement[] = $derived(
    (prepend ?? []).map((el) =>
      createElement(
        el.type,
        normalizeProps(el.props as Record<string, unknown>)
      )
    )
  );

  const element: ReactElement = $derived(
    children
      ? createElement(
          comp,
          reactProps,
          ...normalizedPrepend,
          createElement(SlotBridge, { getHost: hostGetter, bridgeClass: slotClass })
        )
      : createElement(comp, reactProps, ...normalizedPrepend, text)
  );
</script>

{#if children}
  <div bind:this={slotHost} class="gl-slot-host" hidden>
    {@render children()}
  </div>
{/if}

<ReactRoot {element} />

<style>
  div[hidden] {
    display: none;
  }
</style>

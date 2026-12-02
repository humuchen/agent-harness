/**
 * glisse 桥接层测试（Svelte ↔ React）
 * -------------------------------------------------------------------
 * 验证 src/bridge/* 的两个行为契约：
 *  1. GlGlass：Svelte children 在 React Glass 材质层之上
 *     （背景层架构——零 DOM 移动，内容层独立于 React 树）；
 *  2. GlComp：props/事件透传（class → className、小写事件名 → camelCase）
 *     与受控值回传（Switch onCheckedChange）。
 *
 * 时序说明：React 19 首次 commit 在 jsdom 下经调度器异步 flush，
 * 断言一律「轮询等待条件成立」，上限 500ms。
 *
 * 环境：jsdom + vitest 全局垫片（test-setup.ts：canvas 2D / matchMedia /
 * dialog.showModal）—— glisse 的 paintRim 与断点监听依赖这些补丁。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';

/** 本文件挂载过的实例：afterEach 统一卸载，避免 DOM 残留污染其他测试文件。 */
const insts: Array<Record<string, unknown>> = [];
function mountTracked(comp: unknown, props: Record<string, unknown>): void {
  const inst = mount(comp as never, {
    target: document.body,
    props: props as never
  });
  insts.push(inst as unknown as Record<string, unknown>);
}
afterEach(() => {
  for (const inst of insts) unmount(inst as never);
  insts.length = 0;
  document.body.innerHTML = '';
});
import * as glisse from 'glisse';
import GlGlass from './gl-glass.svelte';
import GlComp from './gl-comp.svelte';

/** 轮询等待断言条件成立（每 10ms 一次，上限 500ms）。 */
async function waitFor(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 500;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`waitFor timeout: ${what}`);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('glisse 桥接层', () => {
  it('GlGlass：Svelte children 位于 React Glass 材质层之上', async () => {
    const snippet = createRawSnippet(() => ({
      render: () => '<div data-gl-marker="slot-a">slot-a</div>',
      setup: (el: Element) => {
        el.textContent = 'slot-a';
      }
    }));
    mountTracked(GlGlass, { variant: 'regular', children: snippet } as never);
    await waitFor(
      () => !!document.querySelector('.gl-glass-wrap .lg-glass'),
      'Glass material layer rendered'
    );
    // 内容层独立于 React 树（零 DOM 移动）：marker 直属内容层
    const marker = document.querySelector(
      '.gl-glass-content [data-gl-marker="slot-a"]'
    );
    expect(marker?.textContent).toBe('slot-a');
    // Glass 材质层为装饰层（不拦截交互）
    const bg = document.querySelector('.gl-glass-wrap .lg-glass') as HTMLElement;
    expect(bg?.style.pointerEvents).toBe('none');
  });

  it('GlComp：Switch 受控桥接（onCheckedChange 回传）', async () => {
    // 清理前一测试的残留 DOM（React root 容器一并移除）
    document.body.innerHTML = '';
    let reported: boolean | undefined;
    mountTracked(GlComp, { comp: glisse.Switch, rest: { checked: false, onCheckedChange: (v: boolean) => { reported = v; }, 'aria-label': '测试开关' } } as never);
    await waitFor(
      () => !!document.querySelector('button[aria-label="测试开关"]'),
      'Switch rendered'
    );
    const btn = document.querySelector('button[aria-label="测试开关"]');
    expect(btn).toBeTruthy();
    // Switch 的 click 监听在 React passive effect 中挂载（原生 addEventListener），
    // 比合成事件晚一拍 —— 重试点击直到回调触发
    for (let i = 0; i < 10 && reported === undefined; i++) {
      (btn as HTMLElement).click();
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(reported).toBe(true);
  });

  it('GlComp：props 归一化（class → className、小写事件 → camelCase）', async () => {
    let clicked = 0;
    mountTracked(GlComp, { comp: glisse.Button, rest: { variant: 'filled', class: 'my-btn', onclick: () => { clicked += 1; } }, text: '确定' } as never);
    await waitFor(
      () => !!document.querySelector('button.my-btn.lg-button'),
      'Button rendered with className'
    );
    const btn = document.querySelector('button.my-btn.lg-button') as HTMLElement;
    expect(btn?.textContent).toBe('确定');
    btn.click();
    await waitFor(() => clicked > 0, 'onclick fired');
    expect(clicked).toBe(1);
  });
});

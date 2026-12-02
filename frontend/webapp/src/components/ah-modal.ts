/**
 * ah-modal：统一弹框 —— glisse Dialog（Liquid Glass）实现
 * -------------------------------------------------------------------
 * 保持 AhModal 公开 API 不变（confirm / alert / prompt），内部由
 * @humuchen/mac-ui 的 MacConfirm 换为 glisse 的 React Dialog：
 *   - glisse 是 React 19 组件库，命令式弹框直接在临时容器上
 *     createRoot 渲染（不经 Svelte 桥，无需预先挂载点）；
 *   - 视觉走 glisse 官方 .lg-dialog（玻璃卡 + rim + scrim + 浮层投影）；
 *   - 主题随 <html data-theme> 的 --lg-* 变量自动切换，无需手动下发。
 *
 * 事件契约（与原实现一致）：
 *   - window 上的 ah:close-overlays 会关闭未决弹框（resolve false/null）。
 */
import { createElement, useState, type ReactElement, type KeyboardEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Button, Dialog, Input } from 'glisse';
import { APP_EVENTS } from '../app-events';

export type ModalVariant = 'info' | 'confirm' | 'warning';
export type ModalSize = 'sm' | 'md' | 'lg';

const SIZE_WIDTH: Record<ModalSize, string> = {
  sm: '360px',
  md: '480px',
  lg: '640px'
};

export interface AhModalOptions {
  title?: string;
  message?: string;
  variant?: ModalVariant;
  danger?: boolean;
  size?: ModalSize;
  confirmText?: string;
  cancelText?: string;
}

/** React 侧的受控输入体：内部 state 管理输入值，Enter 提交。 */
function PromptBody({
  placeholder,
  initial,
  onEnter
}: {
  placeholder: string;
  initial: string;
  onEnter: (value: string) => void;
}): ReactElement {
  const [value, setValue] = useState(initial);
  return createElement(Input, {
    value,
    onValueChange: setValue,
    placeholder,
    autoFocus: true,
    style: { maxWidth: 'none' },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') onEnter(value);
    }
  });
}

/**
 * 生命周期包装：临时容器挂载 React 树。
 * - ah:close-overlays → onClosed()（未决 Promise 兜底 resolve）+ finish 清理；
 * - finish 幂等：卸载 React 树并移除容器。
 * 返回 render(el) 供各 API 使用。
 */
function withModalHost(
  onClosed: () => void
): { render: (el: ReactElement) => void; finish: () => void } {
  const host = document.createElement('div');
  host.setAttribute('data-ah-glisse-modal', '');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener(APP_EVENTS.closeOverlays, finish);
    // 未决 Promise 兜底 resolve（路由切换等场景），再清理 DOM
    onClosed();
    root.unmount();
    host.remove();
  };
  window.addEventListener(APP_EVENTS.closeOverlays, finish);
  return {
    render: (el: ReactElement) => root.render(el),
    finish
  };
}

/**
 * 确认框：resolve true=确认 / false=取消或关闭。
 */
function confirmModal(
  opts: AhModalOptions & { maskClosable?: boolean }
): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const settle = (v: boolean) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const { render, finish } = withModalHost(() => settle(false));
    const close = (v: boolean) => {
      settle(v);
      finish();
    };
    render(
      createElement(Dialog, {
        open: true,
        title: opts.title ?? '',
        description: opts.message ?? '',
        dismissible: opts.maskClosable ?? true,
        onOpenChange: (o: boolean) => {
          if (!o) close(false);
        },
        style: { width: SIZE_WIDTH[opts.size ?? 'md'] },
        actions: [
          createElement(
            Button,
            { key: 'cancel', variant: 'glass', onClick: () => close(false) },
            opts.cancelText ?? '取消'
          ),
          createElement(
            Button,
            {
              key: 'ok',
              variant: 'filled',
              destructive: opts.danger ?? opts.variant === 'warning',
              onClick: () => close(true)
            },
            opts.confirmText ?? '确定'
          )
        ]
      })
    );
  });
}

/** 信息提示框：仅有确认按钮，resolve void。 */
function alertModal(opts: AhModalOptions): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const { render, finish } = withModalHost(() => settle());
    const close = () => {
      settle();
      finish();
    };
    render(
      createElement(Dialog, {
        open: true,
        title: opts.title ?? '',
        description: opts.message ?? '',
        dismissible: true,
        onOpenChange: (o: boolean) => {
          if (!o) close();
        },
        style: { width: SIZE_WIDTH[opts.size ?? 'md'] },
        actions: createElement(
          Button,
          { variant: 'filled', onClick: close },
          opts.confirmText ?? '知道了'
        )
      })
    );
  });
}

/** 输入框（prompt 形态）：resolve 输入值；取消/关闭返回 null。 */
function promptModal(
  opts: AhModalOptions & { inputValue?: string; inputPlaceholder?: string }
): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const settle = (v: string | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const { render, finish } = withModalHost(() => settle(null));
    const close = (v: string | null) => {
      settle(v);
      finish();
    };
    const body = createElement(PromptBody, {
      placeholder: opts.inputPlaceholder ?? '',
      initial: opts.inputValue ?? '',
      onEnter: (v: string) => close(v)
    });
    render(
      createElement(Dialog, {
        open: true,
        title: opts.title ?? '',
        description: opts.message ?? '',
        dismissible: true,
        onOpenChange: (o: boolean) => {
          if (!o) close(null);
        },
        style: { width: SIZE_WIDTH[opts.size ?? 'md'] },
        children: body,
        actions: [
          createElement(
            Button,
            { key: 'cancel', variant: 'glass', onClick: () => close(null) },
            opts.cancelText ?? '取消'
          ),
          createElement(
            Button,
            {
              key: 'ok',
              variant: 'filled',
              onClick: () => {
                // 输入值在 PromptBody 内部受控；确认时读取其当前值 ——
                // 经由 hidden input 反射（PromptBody onKeyDown Enter 之外的提交路径）。
                const input = document.querySelector<HTMLInputElement>(
                  '[data-ah-glisse-modal] .lg-input input'
                );
                close(input ? input.value : null);
              }
            },
            opts.confirmText ?? '确定'
          )
        ]
      })
    );
  });
}

/**
 * AhModal 公开 API（保持 `AhModal.confirm(...)` 调用形式不变）。
 */
export const AhModal = {
  confirm: confirmModal,
  alert: alertModal,
  prompt: promptModal
};

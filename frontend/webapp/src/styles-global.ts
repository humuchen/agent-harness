/**
 * 全局样式注入（Svelte 迁移后取代 Lit 的 shadow DOM 样式分发）。
 * ----------------------------------------------------------------
 * Lit 时代：sharedStyles / chatStyles 以 `static styles` 进入各组件的 shadow root，
 * 每个 host 一份拷贝；`:host` 选择器指向各自的 shadow host，面板之间天然隔离。
 *
 * Svelte 时代：无 Shadow DOM。共享样式改为在应用启动时一次性注入 <head>。
 * 两层语义补偿：
 *  1. `:host { ... }` 已在转换脚本中改写为 `.ah-c { ... }`（各组件根元素携带 ah-c 类）；
 *  2. **chatStyles 必须作用域化到 `.chat-root`**：chat 的内部会话侧栏与 app 壳侧栏
 *     同名（`.sidebar`），`.content` / `.topbar` 等壳层类名亦然 —— Lit 的 shadow 边界
 *     隔离了它们，全局注入后会互相劫持（如 ≤900px 时 chat 的抽屉规则把 app 侧栏
 *     滑出屏幕）。scopeCss() 给 chatStyles 的每条规则前缀 `.chat-root`（chat 根内的
 *     元素全部命中，与原 shadow 作用域等价）；宿主级规则（`.ah-c`）已在源文件改写
 *     为 `.chat-root`，前缀器遇到含 .chat-root 的选择器原样保留。
 *
 * 调用点：main.ts 启动第一步（与 initTheme 并列），必须早于任何组件挂载。
 */
import { sharedStyles } from './styles';
import { chatStyles } from './chat-styles';

const CHAT_SCOPE = '.chat-root';

/**
 * 给 CSS 文本的每条顶层选择器加作用域前缀。
 * - 逐字符走大括号深度：只在「选择器上下文」（深度为 0 的前奏）改写；
 * - @media / @supports / @container / @layer 条件块递归处理内部规则；
 * - @keyframes / @font-face / @property 无选择器语义，整体保留；
 * - 逗号分隔的选择器逐段处理：含 `.chat-root` 的段原样保留（宿主级规则已手工改名），
 *   以 `&` 开头的嵌套选择器把 `&` 替换为作用域，其余加 `SCOPE ` 前缀。
 */
export function scopeCss(css: string, scope: string): string {
  const out: string[] = [];
  let i = 0;
  const n = css.length;

  while (i < n) {
    // 顶层注释原样输出
    if (css.startsWith('/*', i)) {
      const end = css.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out.push(css.slice(i, stop));
      i = stop;
      continue;
    }
    const ch = css.charAt(i);
    if (/\s/.test(ch)) {
      out.push(ch);
      i++;
      continue;
    }
    // 读到 { 为止的「前奏」（选择器或 at-rule 头）；跳过前奏内的注释
    const brace = css.indexOf('{', i);
    if (brace === -1) {
      out.push(css.slice(i));
      break;
    }
    let prelude = css.slice(i, brace);
    i = brace + 1; // 消费 '{'
    // 读完整块（已配平的大括号），i 停在 '}' 之后
    const blockStart = i;
    let depth = 1;
    while (i < n && depth > 0) {
      const ch = css[i];
      if (ch === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? n : end + 2;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      i++;
    }
    const block = css.slice(blockStart, i);

    const trimmed = prelude.trimStart();
    if (trimmed.startsWith('@')) {
      if (
        trimmed.startsWith('@keyframes') ||
        trimmed.startsWith('@font-face') ||
        trimmed.startsWith('@property')
      ) {
        // ⚠️ block 从 '{' 之后开始（开括号已被消费），必须补回 '{'——
        //    否则整段 @keyframes 变成无头规则，浏览器解析报错后还会
        //    连带吞掉紧随其后的规则（如 .ctx-ring-wrap 的 position:relative，
        //    导致上下文用量弹层锚点失效、跑到整个 composer 上）。
        out.push(prelude + '{' + block);
      } else if (/^@(media|supports|container|layer)\b/.test(trimmed)) {
        out.push(prelude + '{' + scopeCss(block.slice(1, -1), scope) + '}');
      } else {
        out.push(prelude + block);
      }
      continue;
    }

    // 普通规则：改写选择器（保留前奏中的注释位置）
    const cm = /\/\*[\s\S]*?\*\//.exec(prelude);
    const transform = (sel: string): string =>
      sel
        .split(',')
        .map((part) => {
          const t = part.trim();
          if (!t) return part;
          if (t.includes('.chat-root')) return t;
          if (t.startsWith('&')) return scope + t.slice(1);
          return `${scope} ${t}`;
        })
        .join(', ');
    if (cm) {
      out.push(
        prelude.slice(0, cm.index) +
          cm[0] +
          transform(prelude.slice(cm.index + cm[0].length)) +
          ' {' +
          block
      );
    } else {
      out.push(transform(prelude) + ' {' + block);
    }
  }
  return out.join('');
}

/** 文档级全局 CSS：sharedStyles 全局注入 + chatStyles 作用域化到 .chat-root。 */
/* ── glisse 壳层适配（React 树规则，Svelte scoped 会剔除 → 必须走全局注入）─────
   壳布局类（.shell、.ah-c、.chat-mode）与 React 渲染组件的类（.menu-btn、
   .topbar-refresh、.gl-nav 系、.ah-brand 系）经 JS 字符串传入，Svelte 无法静态
   关联 → 曾放在 app.svelte 的 style 块中被 unused-CSS 剔除，现注入全局。 */
const SHELL_CSS = `
  /* 面板显隐：根元素 hidden 属性（原 :host([hidden]) 语义，全局属性选择器）。 */
  .content [hidden] {
    display: none !important;
  }

  /* ── glisse 壳层适配 ──────────────────────────────────────────────
     壳布局类（.shell/.ah-c/.chat-mode）与 React 渲染组件的类
     （.menu-btn/.topbar-refresh/.gl-nav-*）都经 JS 字符串传入，
     Svelte 无法静态关联 → 一律 :global 作用。 */
  /* 手势壳：仅承载触摸手势，不参与布局（布局由 glisse SidebarProvider 接管）。 */
  .shell-gestures {
    display: contents;
  }
  /* glisse wrapper 默认 min-height:100svh；应用壳锁定视口高度，内容自滚动
     （与原 .shell 约束一致）。移动端自然滚动见下方媒体块。 */
  .shell > .lg-sidebar-wrapper {
    height: 100%;
    min-height: 0;
  }
  /* slotHost 是搬进 inset 的裸 div —— contents 化，让 .main 直接参与
     inset 的纵向 flex（topbar/content/tabbar 高度链不断）。 */
  .lg-sidebar-inset > .gl-slot-host {
    display: contents;
  }
  /* 品牌行（SidebarHeader 内）：logo + 产品名 + 折叠触发器。 */
  .ah-brand .ah-brand-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 6px;
    min-width: 0;
  }
  .ah-brand-logo svg {
    width: 22px;
    height: 22px;
    display: block;
    flex: none;
    color: var(--ah-text);
  }
  .ah-brand-text {
    font-family: var(--ah-font-display);
    font-weight: 700;
    font-size: 16px;
    letter-spacing: -0.02em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
    min-width: 0;
  }
  /* 导航行：状态驱动单类渲染（rail → glyph，展开/移动 → label），display !important
     压制官方 menu-button 对直接子 span 的 display:block 通用规则。 */
  .shell .gl-nav-glyph {
    display: inline-block !important;
    width: 1.4em;
    text-align: center;
    font-size: 14px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .shell .gl-nav-label {
    display: inline !important;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* 移动 overlay（全宽抽屉）：无论 data-state，一律显示 label。 */
  .shell .lg-sidebar[data-mobile] .gl-nav-glyph {
    display: none !important;
  }
  .shell .lg-sidebar[data-mobile] .gl-nav-label {
    display: inline !important;
  }

  /* 顶栏菜单 / 刷新按钮（glisse Button，React 渲染）。
     显隐沿用原规则：menu-btn 移动端显示；topbar-refresh 移动端显示。 */
  .menu-btn {
    flex: none;
    width: 34px;
    height: 34px;
  }
  .topbar-refresh {
    width: 34px;
    height: 34px;
  }
  .topbar-refresh svg,
  .topbar-refresh .gl-html-icon svg {
    width: 16px;
    height: 16px;
    display: block;
  }
  .topbar-refresh.spinning svg {
    animation: ptr-spin 0.7s linear infinite;
  }
  @keyframes ptr-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (min-width: 761px) {
    .topbar-refresh {
      display: none;
    }
  }

  /* 桌面端视口锁定（原 desktopShellCss，现作用于 glisse provider 根）。 */
  @media (min-width: 761px) and (min-height: 761px) {
    .shell.ah-c {
      height: 100vh;
      height: 100dvh;
      overflow: hidden;
    }
  }

  /* 移动端顶层壳覆盖（原 mobileShellCss）。 */
  @media (max-width: 760px), (orientation: landscape) and (max-height: 760px) {
    .shell.ah-c {
      /* 底部固定栏高度：单一来源，供 .content 底部留白引用。 */
      --ah-tabbar-h: calc(48px + env(safe-area-inset-bottom, 0px));
      height: auto;
      min-height: 100dvh;
      overflow: visible;
    }
  }

  /* 对话 Tab 外壳锁定（原 chatShellCss）。 */
  @media (max-width: 900px), (orientation: landscape) and (max-height: 760px) {
    .shell.chat-mode {
      position: fixed;
      inset: 0;
      z-index: 1;
      display: flex;
      flex-direction: row;
      overflow: hidden;
    }
    .shell.chat-mode .main {
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden;
    }
    .shell.chat-mode .topbar {
      display: none;
    }
    .shell.chat-mode .content {
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
      /* 固定底栏 Tab 总高 = 48px + safe-area；chat height:100% 占满
         content-box，composer 落在 content-box 底部。要让输入框与底栏之间
         有 ~16px 呼吸距离 → 留白 = 48px（与共享样式 .content 一致）。 */
      padding-bottom: calc(48px + env(safe-area-inset-bottom, 0px));
    }
    .shell.chat-mode .mobile-tabbar {
      display: none;
    }
  }
`;

export const GLOBAL_CSS: string = [
  sharedStyles,
  SHELL_CSS,
  scopeCss(chatStyles.join('\n'), CHAT_SCOPE)
].join('\n');

const STYLE_ID = 'ah-global-styles';

/** 幂等注入：重复调用只会更新内容，不会叠加 <style> 节点。 */
export function installGlobalStyles(): void {
  if (typeof document === 'undefined') return;
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== GLOBAL_CSS) style.textContent = GLOBAL_CSS;
}

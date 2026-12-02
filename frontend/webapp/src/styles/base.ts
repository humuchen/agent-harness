// 切片自 styles.ts 原文件第 12-484 行，CSS 文本逐字节保留（LF 行尾），仅外层改用 css 组合。
export const base = `
  /* 组件根盒：修复样式模块化拆分时丢失 :host 选择器前缀导致整条规则失效的问题。
     缺 display:block 时自定义元素退回 display:inline；缺令牌则组件不随 [data-theme]
     切换（亮色主题下根背景仍为暗色）且丢失 Inter / 14px 基准排版。
     注意：此处刻意不写 height/overflow —— 移动端顶层壳 ah-app 的
     .ah-c height:auto / min-height:100dvh / overflow:visible 在 app.ts 的
     mobileShellCss（仅注入 ah-app 自身 shadow root）；sharedStyles 被 19 个
     面板组件共用，:host 规则若写在共享层会泄漏到每个面板 host。 */
  .ah-c {
    display: block;
    color: var(--ah-text);
    font-family: var(--ah-font-sans);
    font-size: 14px;
    line-height: 1.5;
  }
  /* 滚动条：细轨道、圆角滑块，hover 才高亮，保持界面干净 */
  ::-webkit-scrollbar {
    width: 8px;
    height: 8px;
  }
  ::-webkit-scrollbar-track {
    background: transparent;
  }
  ::-webkit-scrollbar-thumb {
    background: var(--ah-rim-strong);
    border-radius: 4px;
  }
  ::-webkit-scrollbar-thumb:hover {
    background: var(--ah-text-faint);
  }
  /* 移动端（含 Capacitor WebView）整体隐藏滚动条：文档根、所有滚动容器、
     伪元素全部吃掉。Firefox/WebKit/IE-Edge 三套语法并写。 */
  @media (max-width: 760px), (pointer: coarse) {
    * {
      scrollbar-width: none !important;
      -ms-overflow-style: none !important;
    }
    ::-webkit-scrollbar {
      display: none !important;
      width: 0 !important;
      height: 0 !important;
      background: transparent !important;
    }
    *::-webkit-scrollbar {
      display: none !important;
      width: 0 !important;
      height: 0 !important;
    }
  }
  /* Glisse 顶栏：bg 半透明铺底 + 背后模糊，滚动内容从其下方穿过时呈现玻璃质感 */
  .topbar {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 12px 20px;
    background: var(--lg-surface, var(--ah-glass-strong));
    -webkit-backdrop-filter: blur(var(--ah-blur-strong)) var(--ah-blur-saturate);
    backdrop-filter: blur(var(--ah-blur-strong)) var(--ah-blur-saturate);
    border-bottom: 1px solid var(--ah-border);
    flex: 0 0 auto;
  }
  /* 品牌行（logo + 展开/收起按钮）：PC 侧栏与移动抽屉一致，作为侧栏滚动容器的
     粘性头 —— 导航项上滑时 logo 与按钮固定在顶部不随滚动走。
     关键：sticky 按「滚动口的 padding 边」夹取，所以侧栏顶部那 20px 内边距
     必须挂在品牌行自身（.sidebar 顶 padding 归零，见下），而不是留在滚动容器上；
     否则品牌行 top:0 实际停在 20px 处，滚动口最顶 20px 带子没有背景盖住，
     上滑的导航项会从品牌行上方穿透出来。同一处理见 responsive.ts 移动分支。 */
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    font-family: var(--ah-font-display);
    font-weight: 700;
    font-size: 16px;
    letter-spacing: -0.02em;
    white-space: nowrap;
    justify-content: center;
    position: sticky;
    top: 0;
    z-index: 3;
    background: var(--lg-surface, var(--ah-glass-strong));
    -webkit-backdrop-filter: blur(var(--ah-blur-strong)) var(--ah-blur-saturate);
    backdrop-filter: blur(var(--ah-blur-strong)) var(--ah-blur-saturate);
    padding: 20px 0 0;
    box-shadow: 0 6px 8px -6px rgba(0, 0, 0, 0.35);
  }
  .sidebar-toggle {
    margin-left: auto;
    width: 26px;
    height: var(--ah-h-md);
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--ah-radius-sm);
    background: var(--ah-glass);
    box-shadow: inset 0 0 0 0.5px var(--ah-rim), inset 0 1px 1px var(--ah-shine);
    border: none;
    color: var(--ah-text-muted);
    cursor: pointer;
    font-family: inherit;
    transition: color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
  }
  /* 展开/收起图标（面板左栏样式：圆角矩形＋左侧竖直分隔线） */
  .sidebar-toggle .toggle-icon {
    width: 16px;
    height: 14px;
    display: block;
  }
  .sidebar-toggle:hover {
    color: var(--ah-text);
    background: var(--ah-glass-active);
    box-shadow: inset 0 0 0 0.5px var(--ah-rim-strong), inset 0 1px 1px var(--ah-shine);
  }
  .logo {
    width: 22px;
    height: var(--ah-h-sm);
    flex: 0 0 auto;
    display: block;
    color: var(--ah-text);
  }
  /* 桌面端隐藏侧栏产品名（品牌文字统一收敛到「我的」页），但 logo 保留：
     展开态（240px）放出 logo；收起为 64px 图标轨时 22+8+26=56px 放不下，隐藏。
     手机抽屉不命中本媒体块，仍显示 logo + 产品名（见 app.ts 的对称排除说明）。 */
  @media (min-width: 761px) and (min-height: 761px) {
    .sidebar.collapsed .brand .logo {
      display: none;
    }
  }
  .state {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    flex: 1;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    padding: 3px 10px;
    border-radius: var(--ah-radius-pill);
    background: var(--ah-glass);
    box-shadow: inset 0 0 0 0.5px var(--ah-rim);
    font-size: 12px;
    color: var(--ah-text-muted);
    white-space: nowrap;
    font-family: var(--ah-font-mono);
  }
  .pill.ok {
    color: var(--ah-success);
    background: var(--ah-success-soft);
    border-color: transparent;
    box-shadow: inset 0 0 0 0.5px var(--ah-success-soft);
  }
  .pill.err {
    color: var(--ah-danger);
    background: var(--ah-danger-soft);
    border-color: transparent;
    box-shadow: inset 0 0 0 0.5px var(--ah-danger-soft);
  }
  .token {
    background: var(--ah-glass-soft);
    box-shadow: inset 0 0 0 0.5px var(--ah-rim), inset 0 4px 10px var(--ah-field-inner);
    border: none;
    color: var(--ah-text);
    border-radius: var(--ah-radius-sm);
    padding: 6px 10px;
    width: 220px;
    font-size: 13px;
  }
  .theme-toggle {
    padding: 4px 12px;
    border-radius: var(--ah-radius-pill);
    background: var(--ah-glass);
    box-shadow: inset 0 0 0 0.5px var(--ah-rim), inset 0 1px 1px var(--ah-shine);
    border: none;
    color: var(--ah-text-muted);
    font-size: 12px;
    cursor: pointer;
    font-family: inherit;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    /* 点击微交互：悬停变色 + 按下回缩，过渡柔和 */
    transition: color 0.18s ease, box-shadow 0.18s ease, transform 0.12s ease,
      background 0.18s ease;
  }
  .theme-toggle:hover {
    color: var(--ah-text);
    background: var(--ah-glass-active);
    box-shadow: inset 0 0 0 0.5px var(--ah-rim-strong), inset 0 1px 1px var(--ah-shine);
  }
  .theme-toggle:active {
    transform: scale(0.92);
  }
  /* 切换瞬间图标翻转一次（仅折叠态：展开态图标 display:none 不显示；
     由 app.ts 在 setTheme 后给按钮临时挂 .spun 类触发，500ms 后移除）。 */
  .sidebar.collapsed .theme-toggle .theme-icon {
    transition: transform 0.4s cubic-bezier(0.4, 0, 0.2, 1);
  }
  .sidebar.collapsed .theme-toggle.spun .theme-icon {
    animation: ah-theme-spin 0.5s cubic-bezier(0.4, 0, 0.2, 1);
  }
  @keyframes ah-theme-spin {
    0% {
      transform: rotateY(0deg) scale(1);
    }
    50% {
      transform: rotateY(90deg) scale(0.7);
    }
    100% {
      transform: rotateY(0deg) scale(1);
    }
  }
  .theme-icon {
    display: none;
  }
  .sidebar.collapsed .theme-text {
    display: none;
  }
  .sidebar.collapsed .theme-icon {
    display: inline;
    font-size: 14px;
  }
  .sidebar.collapsed .theme-toggle {
    padding: 6px;
    border-radius: var(--ah-radius-md);
  }
  /* 应用骨架：左侧 240 导航 + 右侧主区（顶栏 + 内容），对齐设计稿。
     整个 shell 占满视口；内容区按内容自然高度，超出可视区时内部滚动，避免 body 全局滚动条。
     background/color 用 --ah-canvas 等语义令牌，随 [data-theme] 切换，
     确保移动端 WebView（不渲染 html/body 背景）下内容区也能正确亮/暗。 */
  .shell {
    display: flex;
    height: 100%;
    min-height: 100dvh;
    background: var(--ah-canvas);
    color: var(--ah-text);
    overflow: hidden;
  }
  /* Glisse 侧栏：半透明玻璃板 + 背后模糊 + 右缘细分隔；主区内容滑过时透出玻璃质感 */
  .sidebar {
    flex: 0 0 240px;
    width: 240px;
    background: var(--lg-surface, var(--ah-glass-strong));
    -webkit-backdrop-filter: blur(var(--ah-blur-strong)) var(--ah-blur-saturate);
    backdrop-filter: blur(var(--ah-blur-strong)) var(--ah-blur-saturate);
    border-right: 1px solid var(--ah-border);
    /* 顶内边距为 0：那 20px 挪到 .brand 自身（见上），否则粘性品牌行会被
       夹在 20px 处，滚动时导航项从品牌行上方穿透。 */
    padding: 0 14px 20px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    // height: 100%;
    box-sizing: border-box;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--ah-border) transparent;
    /* 展开收起过渡：.sidebar 是 .shell 的 flex 子项，实际宽度由 flex-basis
       决定（flex: 0 0 240px → 0 0 64px），width 声明不参与布局。过渡必须
       覆盖 flex-basis，否则收起/展开时面板宽度瞬间跳变（width 的过渡
       永远不会生效，因为布局尺寸根本不看它）。 */
    transition:
      width 180ms ease,
      flex-basis 180ms ease,
      padding 180ms ease;
  }
  .sidebar.collapsed {
    flex: 0 0 64px;
    width: 64px;
    padding: 0 10px 20px;
  }
  .sidebar.collapsed .brand-text {
    display: none;
  }
  .sidebar.collapsed .sidebar-toggle {
    margin-left: 0;
  }
  .nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  /* 分组标题（分组定义见 app.ts 的 GROUP_TITLE）：
     PC 侧边栏与移动端抽屉**一致显示**，不再按端区分。
     唯二不显示的场景：① 侧边栏收起为图标轨（.sidebar.collapsed，见下）；
     ② 该分组在 TABS 里没有条目（app.ts 渲染时直接不产出节点）。 */
  .nav-group-title {
    display: block;
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.4px;
    color: var(--ah-text-faint);
    padding: 12px 8px 4px;
    text-transform: uppercase;
  }
  .nav-group-title:first-child {
    padding-top: 0;
  }
  .nav-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    border-radius: 10px;
    color: var(--ah-text-muted);
    padding: 9px 12px;
    cursor: pointer;
    font-size: 14px;
    font-family: inherit;
    position: relative;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .nav-item:hover {
    background: var(--ah-hover);
    color: var(--ah-text);
  }
  .nav-item.active {
    background: var(--ah-accent-soft);
    color: var(--ah-accent);
    font-weight: 600;
    border-left: 3px solid var(--ah-accent);
    border-radius: 0 10px 10px 0;
    padding-left: 9px;
  }
  /* 收起态（64px 图标轨）：导航文字被首字字形替代，分组标题同步隐藏 ——
     文字都没了，标题在这条 44px 内容宽里只会折行成噪点。
     注意此条**也会命中移动端抽屉**（移动端侧边栏同样带 collapsed 类），
     抽屉是完整文字形态、需要分组标题，故 responsive.ts 的 ≤760px 分支里
     仍要把标题覆盖回 block（文字则由 .nav-text 覆盖回 inline）。 */
  .sidebar.collapsed .nav-group-title,
  .sidebar.collapsed .nav-text {
    display: none;
  }
  .sidebar.collapsed .nav-item {
    justify-content: center;
    padding: 9px 4px;
    border-left: none;
    border-radius: 10px;
  }
  .sidebar.collapsed .nav-item.active {
    border-left: none;
    border-radius: 10px;
    padding-left: 4px;
  }
  .sidebar.collapsed .nav-item.active::after {
    content: '';
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 3px;
    height: 18px;
    border-radius: 0 2px 2px 0;
    background: var(--ah-accent);
  }
  /* 展开/收起文字过渡：宽度过渡在 .sidebar 上，但 .brand-text / .nav-text /
     .nav-group-title 在收起态是 display:none，无法用 transition 参与动画
     （display 切换不可过渡）。改为仅在展开态（:not(.collapsed)）挂 fade-in
     关键帧 —— display:none → 恢复显示时元素重新渲染，动画随之重放，
     文字在面板展开的同时淡入，不再瞬间闪现。收起态不挂动画（display:none
     移除无过渡可言，宽度收窄本身就足够顺滑）。
     仅限 :not(.collapsed) 还有一层意图：移动端抽屉带 collapsed 类但覆盖回
     完整文字形态，此处不命中即不给抽屉文字加动画，避免误伤。 */
  @keyframes ah-nav-fade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  .sidebar:not(.collapsed) .brand-text,
  .sidebar:not(.collapsed) .nav-text,
  .sidebar:not(.collapsed) .nav-group-title {
    animation: ah-nav-fade 200ms ease both;
  }
  /* 桌面展开态的 logo 在收起时被隐藏（见上方媒体块），展开恢复显示时同样淡入。 */
  @media (min-width: 761px) and (min-height: 761px) {
    .sidebar:not(.collapsed) .brand .logo {
      animation: ah-nav-fade 200ms ease both;
    }
  }
  /* 尊重「减少动效」系统偏好：文字淡入一并关闭。 */
  @media (prefers-reduced-motion: reduce) {
    .sidebar:not(.collapsed) .brand-text,
    .sidebar:not(.collapsed) .nav-text,
    .sidebar:not(.collapsed) .nav-group-title,
    .sidebar:not(.collapsed) .brand .logo {
      animation: none;
    }
  }
  .sidebar.collapsed .nav-item::before {
    content: attr(data-short);
    font-size: 14px;
    font-weight: 500;
  }
  .nav-spacer {
    flex: 1;
  }
  .sidebar-foot {
    border-top: 1px solid var(--ah-border);
    padding-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .topbar {
    /* 移动端安全区：顶部状态栏（刘海）占用空间 */
    padding-top: max(12px, env(safe-area-inset-top));
  }
  .content {
    flex: 1 1 0%;
    min-height: 0;
    overflow: hidden;
    padding: 24px 32px;
    /* 移动端安全区：底部导航条（手势条）占用空间 */
    padding-bottom: calc(24px + env(safe-area-inset-bottom));
    width: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }
  /* 对话页全幅铺满：去掉外边距与外层滚动，由 ah-chat 内部自管滚动。 */
  .content.chat {
    flex: 1 1 auto;
    height: 100%;
    padding: 0;
    overflow: hidden;
    display: block;
  }
  /* 各页面根元素填充剩余空间，内容超高时内部滚动 */
  section,
  .mcp-layout,
  .plugin-view,
  .wrap {
    flex: 1 1 0%;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
  }
  /* Glisse 页面卡片：细描边 + 大圆角 + 柔和投影；玻璃高光只给 chrome 层，
     内容卡片保持不透明底色以保证长文可读性（与 Glisse 文档页卡片一致）。 */
  section {
    background: var(--ah-surface-1);
    border: 1px solid var(--ah-border);
    border-radius: var(--ah-radius-lg);
    padding: 24px 24px;
    box-shadow: var(--ah-shadow);
  }

  .card {
    background: var(--ah-surface-2);
    border: 1px solid var(--ah-border);
    border-radius: var(--ah-radius-md);
    padding: 16px 18px;
    max-height: 800px;
    overflow-y: auto;
  }

  h2 {
    margin: 0 0 12px;
    font-family: var(--ah-font-display);
    font-size: 18px;
    font-weight: 650;
    letter-spacing: -0.02em;
  }
  h3 {
    margin: 16px 0 8px;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--ah-text-muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px;
    margin-bottom: 12px;
  }
  .row {
    display: flex;
    gap: 10px;
    align-items: flex-end;
    flex-wrap: wrap;
    margin-bottom: 10px;

    &:first-child {
      margin-top: 10px;
    }
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--ah-text-muted);
  }
  label.block {
    margin-bottom: 12px;
  }
  label.grow {
    flex: 1;
  }
  /* ── 表单控件：glisse 官方规格 ─────────────────────────────────────
     glisse styles.css（main.ts 全局注入）提供 --lg-* 主题变量
     （随 :root[data-theme] 切换）。此处把官方 .lg-input 的控件配方
     应用到原生 input/select/textarea —— 与 React 桥组件
     （GlComp → glisse.Input 等）共用同一套变量，视觉完全同源。 */
  input,
  select,
  textarea {
    display: flex;
    align-items: center;
    gap: 10px;
    box-sizing: border-box;
    height: var(--lg-control-size, 32px);
    padding: 0 var(--lg-control-pad, 14px);
    border: 0;
    border-radius: calc(var(--lg-control-size, 32px) / 2);
    background-color: var(--lg-field-glass, rgb(252 252 252 / 0.5));
    color: var(--lg-foreground, var(--ah-text));
    font: inherit;
    font-size: var(--lg-control-font, 13px);
    /* 官方 field 玻璃：顶部内凹 + 0.5px 外描边 + 两侧收边 + 落影 */
    box-shadow:
      inset 0 4px 10px var(--lg-field-inner, rgb(0 0 0 / 0.06)),
      0 0 0 0.5px var(--lg-field-outline, rgb(0 0 0 / 0.09)),
      1.5px 0 0 -0.5px var(--lg-field-shade, rgb(0 0 0 / 0.05)),
      -1.5px 0 0 -0.5px var(--lg-field-shade, rgb(0 0 0 / 0.05)),
      0 1px 3px var(--lg-drop, rgb(0 0 0 / 0.06));
    -webkit-backdrop-filter: blur(var(--lg-blur, 3px)) brightness(var(--lg-gain, 1))
      saturate(var(--lg-field-saturate, 1.1));
    backdrop-filter: blur(var(--lg-blur, 3px)) brightness(var(--lg-gain, 1))
      saturate(var(--lg-field-saturate, 1.1));
    outline: none;
    transition: background-color 200ms ease, box-shadow 200ms ease;
  }
  textarea {
    height: auto;
    min-height: calc(var(--lg-control-size, 32px) * 1.75);
    padding: 8px 12px;
    border-radius: var(--ah-radius-md);
    resize: vertical;
    line-height: 1.55;
  }
  input::placeholder,
  textarea::placeholder {
    color: var(--lg-muted, var(--ah-text-muted));
  }
  /* 官方聚焦环（--lg-ring）+ 激活玻璃 */
  input:focus,
  select:focus,
  textarea:focus {
    background-color: var(--lg-field-glass-active, rgb(236 236 240 / 0.8));
    box-shadow:
      inset 0 4px 10px var(--lg-field-inner, rgb(0 0 0 / 0.06)),
      0 0 0 0.5px var(--lg-field-outline, rgb(0 0 0 / 0.09)),
      0 0 0 2px color-mix(in srgb, var(--lg-fill, #0088ff) 55%, transparent),
      0 1px 3px var(--lg-drop, rgb(0 0 0 / 0.06));
  }
  select {
    cursor: pointer;
  }

  /* ── 按钮：glisse 官方规格 ────────────────────────────────────────
     默认 button = 官方 filled 变体（主操作，--lg-fill 蓝底白字）；
     button.ghost = 官方默认玻璃变体（field glass + rim）；
     button.danger = 官方 destructive（红玻璃白字）。 */
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: var(--lg-control-size, 32px);
    padding: 0 var(--lg-control-pad, 14px);
    border: 0;
    border-radius: calc(var(--lg-control-size, 32px) / 2);
    font: inherit;
    font-size: var(--lg-control-font, 13px);
    font-weight: 500;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    user-select: none;
    -webkit-user-select: none;
    transition: background-color 200ms ease, color 200ms ease;
    color: #fff;
    background-color: var(--lg-tint, var(--lg-fill, #0088ff));
    box-shadow: 0 1px 3px var(--lg-drop, rgb(0 0 0 / 0.06));
  }
  button:hover:not(:disabled) {
    background-color: color-mix(in srgb, var(--lg-tint, var(--lg-fill, #0088ff)) 86%, var(--lg-foreground, #000) 6%);
  }
  button:active:not(:disabled) {
    filter: brightness(0.94);
  }
  button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  /* 次级（ghost）按钮：官方 field 玻璃变体 */
  button.ghost {
    color: var(--lg-foreground, var(--ah-text));
    background-color: var(--lg-field-glass, rgb(252 252 252 / 0.5));
    box-shadow:
      inset 0 4px 10px var(--lg-field-inner, rgb(0 0 0 / 0.06)),
      0 0 0 0.5px var(--lg-field-outline, rgb(0 0 0 / 0.09)),
      0 1px 3px var(--lg-drop, rgb(0 0 0 / 0.06));
  }
  button.ghost:hover:not(:disabled) {
    background-color: var(--lg-field-glass-active, rgb(236 236 240 / 0.8));
    color: var(--lg-foreground, var(--ah-text));
  }
  /* 危险操作：官方 destructive 红玻璃 */
  button.danger {
    color: #fff;
    background-color: color-mix(in srgb, var(--lg-destructive, #ff383c) 82%, transparent);
    box-shadow:
      inset 0 0 0 0.5px color-mix(in srgb, var(--lg-destructive, #ff383c) 45%, transparent),
      0 1px 3px var(--lg-drop, rgb(0 0 0 / 0.06));
  }
  button.danger:hover:not(:disabled) {
    background-color: var(--lg-destructive, #ff383c);
  }
  .muted {
    color: var(--ah-text-muted);
  }
  .error {
    // background: var(--ah-danger-soft);
    // border: 1px solid var(--ah-danger);
    color: var(--ah-danger);
    border-radius: var(--ah-radius-sm);
    padding: 8px 12px;
    margin: 10px 0;
    font-size: 13px;
  }
  .warn {
    // background: var(--ah-warning-soft);
    // border: 1px solid var(--ah-warning);
    color: var(--ah-warning) !important;
    border-radius: var(--ah-radius-sm);
    // padding: 8px 12px;
    // margin: 10px 0;
    font-size: 13px;
  }
  .stream {
    margin-top: 12px;
    background: var(--ah-canvas);
    border: 1px solid var(--ah-border);
    border-radius: var(--ah-radius-md);
    padding: 10px;
    max-height: 340px;
    overflow: auto;
    font-family: var(--ah-font-mono);
    font-size: 12px;
  }
  .ev {
    display: flex;
    gap: 8px;
    padding: 2px 0;
    border-bottom: 1px solid var(--ah-border);
  }
  .ev-type {
    color: var(--ah-accent);
    flex: 0 0 150px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ev-body {
    color: var(--ah-text-muted);
    word-break: break-all;
  }
  .list {
    margin: 0;
    padding-left: 18px;
  }
  .list li {
    margin: 4px 0;
  }

  /* ── 代码语法高亮（highlight.js token → 语义令牌）───────────────────────
     放在共享层（sharedStyles 的 base 段）而非对话样式内：同一份 token 配色要同时
     服务对话气泡（.msg-text）与运行详情（.codeblock.rich）两套容器，
     分两处维护必然漂移。此处只声明「颜色」这一跨容器不变的语义，
     容器各自的底色 / 内距 / 圆角仍由各容器样式决定。
     刻意不引入 hljs 官方主题 CSS：那是写死色值的单主题方案，无法跟随 [data-theme]。
     选择器不加容器前缀，靠 --ah-hl-* 随主题切换，零重复。 */
  .hljs {
    /* 兜底：hljs 主题缺省不设置背景，避免误继承到 code 的行内胶囊底色。 */
    background: none;
    color: inherit;
  }
  .hljs-comment,
  .hljs-quote {
    color: var(--ah-hl-com);
    font-style: italic;
  }
  .hljs-keyword,
  .hljs-selector-tag,
  .hljs-doctag,
  .hljs-formula {
    color: var(--ah-hl-kw);
  }
  .hljs-string,
  .hljs-regexp,
  .hljs-meta .hljs-string {
    color: var(--ah-hl-str);
  }
  .hljs-number,
  .hljs-literal,
  .hljs-symbol,
  .hljs-bullet,
  .hljs-link {
    color: var(--ah-hl-num);
  }
  .hljs-title,
  .hljs-section {
    color: var(--ah-hl-fn);
  }
  .hljs-attr,
  .hljs-attribute,
  .hljs-variable,
  .hljs-template-variable,
  .hljs-property,
  .hljs-meta,
  .hljs-params,
  .hljs-selector-attr {
    color: var(--ah-hl-attr);
  }
  .hljs-type,
  .hljs-built_in,
  .hljs-class .hljs-title,
  .hljs-title.class_ {
    color: var(--ah-hl-type);
  }
  .hljs-tag,
  .hljs-name,
  .hljs-selector-id,
  .hljs-selector-class,
  .hljs-selector-pseudo {
    color: var(--ah-hl-tag);
  }
  /* diff：新增 / 删除行的整行底色，是 diff 可读性的主要来源。 */
  .hljs-addition {
    color: var(--ah-hl-ins);
    background: var(--ah-hl-ins-bg);
  }
  .hljs-deletion {
    color: var(--ah-hl-del);
    background: var(--ah-hl-del-bg);
  }
  .hljs-emphasis {
    font-style: italic;
  }
  .hljs-strong {
    font-weight: 600;
  }
`;

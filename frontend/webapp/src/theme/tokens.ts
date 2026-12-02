/**
 * 主题与令牌层（Theme & Design Tokens）
 * ---------------------------------------------------------------
 * - 语义化令牌（--ah-*）与具体色值解耦：组件只引用 --ah-*，绝不写死颜色。
 * - 通过 <html data-theme="dark|light"> 切换主题。CSS 自定义属性会沿 shadow DOM
 *   边界向上继承，因此单个注入 <head> 的全局样式表即可驱动所有组件。
 * - 扩展新主题 = 新增一个 :root[data-theme="x"] 块，组件零改动。
 */

export type Theme = 'dark' | 'light';

// dark：对齐 Glisse Liquid Glass 设计语言（glisse.kelvinzhang.com，zinc 灰阶 + #0a84ff accent）。
// 画布 / 不透明层取 Glisse 的 --bg / --thread / --window；玻璃层用 --ah-glass-* 半透明填充，
// 配合 backdrop-filter（见 --ah-blur / --ah-blur-strong）与 0.5px 描边（--ah-rim）呈现液态玻璃质感。
const darkTokens = `
  --ah-canvas: #0a0a0a;
  --ah-surface-1: #1e1e1e;
  --ah-surface-2: #2a2a2a;
  --ah-surface-3: #3b3b3d;
  --ah-skeleton-base: #232326;
  --ah-skeleton-peak: #3b3b3d;
  --ah-border: #232326;
  --ah-text: #fafafa;
  --ah-text-muted: #a1a1a6;
  --ah-text-faint: #6b6b70;
  --ah-accent: #0a84ff;
  --ah-accent-strong: #08f;
  --ah-accent-soft: rgba(10, 132, 255, 0.15);
  --ah-success: #86efac;
  --ah-success-soft: rgba(134, 239, 172, 0.14);
  --ah-warning: #fbbf24;
  --ah-warning-soft: rgba(251, 191, 36, 0.14);
  --ah-danger: #ff4245;
  --ah-danger-soft: rgba(255, 66, 69, 0.15);

  /* ── Liquid Glass 玻璃层令牌 ──
     glass：玻璃填充（半透明，需与 backdrop-filter 成对使用）；
     glass-active：按压 / 激活时加深的玻璃（Glisse --lg-glass-active）；
     hover：悬停叠加层（Glisse --lg-hover，暗色为白色 10%）；
     rim：0.5px 内描边色（Glisse --lg-edge）；
     shine：顶部镜面高光（Glisse inset 0 1px 1px 白色高光）；
     field-inner：输入场顶部内阴影（Glisse --lg-field-inner，按下玻璃凹陷感）；
     drop：玻璃控件投影色（Glisse --lg-drop）；
     shadow：浮层大投影（Glisse 0 12px 40px / 0 16px 48px 系）；
     blur：控件级玻璃模糊；blur-strong：浮层 / 大面积容器模糊。 */
  --ah-glass: rgba(89, 87, 85, 0.62);
  --ah-glass-strong: rgba(40, 40, 40, 0.87);
  --ah-glass-soft: rgba(89, 87, 85, 0.38);
  --ah-glass-active: rgba(70, 70, 70, 0.62);
  --ah-hover: rgba(255, 255, 255, 0.10);
  --ah-active: rgba(255, 255, 255, 0.17);
  --ah-rim: rgba(255, 255, 255, 0.13);
  --ah-rim-strong: rgba(255, 255, 255, 0.22);
  --ah-shine: rgba(255, 255, 255, 0.22);
  --ah-field-inner: rgba(0, 0, 0, 0.25);
  --ah-drop: rgba(0, 0, 0, 0.06);
  --ah-blur: 8px;
  --ah-blur-strong: 16px;
  --ah-blur-saturate: saturate(1.5);

  /* 代码语法高亮（hljs token → 语义色映射）。
     hljs 只输出 <span class>，不输出内联样式 —— 因此配色可以完全由这套令牌接管，
     这也是选它而非 Shiki 的原因（Shiki 倾向内联 style，会迫使净化层放开 style 白名单）。
     取值对齐 Glisse 暗色代码主题（--sh-*：keyword #f9a8d4 / string #86efac /
     property #7dd3fc / entity #5eead4 / comment #6b6b70），与画布 #111113 的对比度已核对。 */
  --ah-code-bg: #111113;
  --ah-hl-kw: #f9a8d4;
  --ah-hl-str: #86efac;
  --ah-hl-num: #7dd3fc;
  --ah-hl-com: #6b6b70;
  --ah-hl-fn: #c4b5fd;
  --ah-hl-attr: #7dd3fc;
  --ah-hl-type: #5eead4;
  --ah-hl-tag: #86efac;
  --ah-hl-ins: #86efac;
  --ah-hl-ins-bg: rgba(134, 239, 172, 0.13);
  --ah-hl-del: #fda4af;
  --ah-hl-del-bg: rgba(253, 164, 175, 0.13);

  /* 横向滚动容器的边缘阴影（.md-table-wrap 等）：
     用于提示「右侧还有内容」，因为本产品在 ≤760px 全局隐藏了滚动条。
     阴影画在内容**下方**（背景层），文字本身不会被淡化，因此需要较高不透明度
     才能在 #1e1e1e 上形成一眼可辨的暗带 —— 取值经像素采样核对。 */
  --ah-scroll-shadow: rgba(0, 0, 0, 0.82);
  --ah-radius-sm: 8px;
  --ah-radius-md: 12px;
  --ah-radius-lg: 14px;
  --ah-radius-pill: 999px;
  --ah-h-sm: 22px;
  --ah-h-md: 26px;
  --ah-h-lg: 28px;
  --ah-font-sans: 'Geist Variable', 'Geist', 'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  --ah-font-display: 'Geist Variable', 'Geist', 'Inter Tight', 'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  --ah-font-mono: 'Geist Mono Variable', 'Geist Mono', ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace;
  /* Glisse 玻璃投影体系：控件 0 1px 3px drop；浮层 0 12px 40px / 0 16px 48px。 */
  --ah-shadow: 0 1px 3px var(--ah-drop), 0 6px 24px rgba(0, 0, 0, 0.20);
  --ah-shadow-modal: inset 0 0 0 0.5px var(--ah-rim), 0 16px 48px rgba(0, 0, 0, 0.45);
  color-scheme: dark;
`;

// light：同一定义、浅色映射，便于后续多主题适配。取值对齐 Glisse 浅色令牌
// （--bg #fff / --muted #6b6b70 / --line #e7e7ea / --subtle #f6f6f7 / accent #08f）。
const lightTokens = `
  --ah-canvas: #ffffff;
  --ah-surface-1: #ffffff;
  --ah-surface-2: #f6f6f7;
  --ah-surface-3: #e9e9eb;
  --ah-skeleton-base: #e7e7ea;
  --ah-skeleton-peak: #f6f6f7;
  --ah-border: #e7e7ea;
  --ah-text: #0a0a0a;
  --ah-text-muted: #6b6b70;
  --ah-text-faint: #a1a1a6;
  --ah-accent: #0091ff;
  --ah-accent-strong: #08f;
  --ah-accent-soft: rgba(0, 145, 255, 0.10);
  --ah-success: #15803d;
  --ah-success-soft: rgba(21, 128, 61, 0.10);
  --ah-warning: #b45309;
  --ah-warning-soft: rgba(180, 83, 9, 0.10);
  --ah-danger: #ff383c;
  --ah-danger-soft: rgba(255, 56, 60, 0.10);

  /* Liquid Glass 玻璃层令牌（浅色映射）：
     glass 用 Glisse --window-glass（#e6e6e6 60%）系；hover 为黑色 5%（--lg-hover）。 */
  --ah-glass: rgba(230, 230, 230, 0.60);
  --ah-glass-strong: rgba(250, 250, 252, 0.85);
  --ah-glass-soft: rgba(236, 235, 234, 0.45);
  --ah-glass-active: rgba(236, 236, 240, 0.85);
  --ah-hover: rgba(0, 0, 0, 0.05);
  --ah-active: rgba(0, 0, 0, 0.10);
  --ah-rim: rgba(0, 0, 0, 0.10);
  --ah-rim-strong: rgba(0, 0, 0, 0.16);
  --ah-shine: rgba(255, 255, 255, 0.55);
  --ah-field-inner: rgba(0, 0, 0, 0.06);
  --ah-drop: rgba(0, 0, 0, 0.06);
  --ah-blur: 8px;
  --ah-blur-strong: 16px;
  --ah-blur-saturate: saturate(1.5);

  /* 代码高亮浅色映射：Glisse 浅色 --sh-*（keyword #be185d / string #15803d /
     property #0369a1 / entity #0f766e / class #7c3aed）。亮色下关键字/字符串若沿用暗色的高亮色，
     在白底上会出现明显不足的对比度（如 #A5D6FF 接近不可读），故必须独立取值。 */
  --ah-code-bg: #f6f6f7;
  --ah-hl-kw: #be185d;
  --ah-hl-str: #15803d;
  --ah-hl-num: #0369a1;
  --ah-hl-com: #a1a1aa;
  --ah-hl-fn: #7c3aed;
  --ah-hl-attr: #0369a1;
  --ah-hl-type: #0f766e;
  --ah-hl-tag: #15803d;
  --ah-hl-ins: #15803d;
  --ah-hl-ins-bg: rgba(21, 128, 61, 0.10);
  --ah-hl-del: #be123c;
  --ah-hl-del-bg: rgba(190, 18, 60, 0.10);

  /* 见暗色同名令牌说明。亮色底本身已足够亮，0.16 即可形成可辨边缘。 */
  --ah-scroll-shadow: rgba(0, 0, 0, 0.16);
  --ah-radius-sm: 8px;
  --ah-radius-md: 12px;
  --ah-radius-lg: 14px;
  --ah-radius-pill: 999px;
  --ah-h-sm: 22px;
  --ah-h-md: 26px;
  --ah-h-lg: 28px;
  --ah-font-sans: 'Geist Variable', 'Geist', 'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  --ah-font-display: 'Geist Variable', 'Geist', 'Inter Tight', 'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  --ah-font-mono: 'Geist Mono Variable', 'Geist Mono', ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace;
  --ah-shadow: 0 1px 3px var(--ah-drop), 0 6px 24px rgba(0, 0, 0, 0.08);
  --ah-shadow-modal: inset 0 0 0 0.5px var(--ah-rim), 0 16px 48px rgba(0, 0, 0, 0.14);
  color-scheme: light;
`;

/** 注入 <head> 的全局主题样式：默认兜底 dark，dark/light 显式可切换。 */
export const THEME_CSS = `
/* ── 主题切换颜色过渡 ────────────────────────────────────────────────
   把所有「深色/浅色取值不同」的颜色令牌注册为 @property（带 <color> 语法），
   使其计算值可被浏览器插值；切换 data-theme 时在 <html> 上临时挂
   .ah-theme-anim 类（见 withThemeAnimation），对这批自定义属性做 0.45s 过渡。
   自定义属性沿继承向下传递 —— 过渡期间每一帧 html 上的插值都会重新解析
   所有消费方的 var(--ah-*)（含 shadow DOM 内部），因此整页颜色平滑渐变，
   而不是瞬间跳变。
   - initial-value 取 dark 值（与 :root 默认块一致）。
   - 不支持 @property 的旧引擎静默降级为即时切换，无副作用。
   - 取值在两个主题间完全相同的令牌（radius / 字号 / 字体 / 高度）无需注册。 */
@property --ah-canvas        { syntax: '<color>';  inherits: true; initial-value: #0a0a0a; }
@property --ah-surface-1     { syntax: '<color>';  inherits: true; initial-value: #1e1e1e; }
@property --ah-surface-2     { syntax: '<color>';  inherits: true; initial-value: #2a2a2a; }
@property --ah-surface-3     { syntax: '<color>';  inherits: true; initial-value: #3b3b3d; }
@property --ah-skeleton-base { syntax: '<color>';  inherits: true; initial-value: #232326; }
@property --ah-skeleton-peak { syntax: '<color>';  inherits: true; initial-value: #3b3b3d; }
@property --ah-border        { syntax: '<color>';  inherits: true; initial-value: #232326; }
@property --ah-text          { syntax: '<color>';  inherits: true; initial-value: #fafafa; }
@property --ah-text-muted    { syntax: '<color>';  inherits: true; initial-value: #a1a1a6; }
@property --ah-text-faint    { syntax: '<color>';  inherits: true; initial-value: #6b6b70; }
@property --ah-accent        { syntax: '<color>';  inherits: true; initial-value: #0a84ff; }
@property --ah-accent-strong { syntax: '<color>';  inherits: true; initial-value: #0091ff; }
@property --ah-accent-soft   { syntax: '<color>';  inherits: true; initial-value: rgba(10,132,255,0.15); }
@property --ah-success       { syntax: '<color>';  inherits: true; initial-value: #86efac; }
@property --ah-success-soft  { syntax: '<color>';  inherits: true; initial-value: rgba(134,239,172,0.14); }
@property --ah-warning       { syntax: '<color>';  inherits: true; initial-value: #fbbf24; }
@property --ah-warning-soft  { syntax: '<color>';  inherits: true; initial-value: rgba(251,191,36,0.14); }
@property --ah-danger        { syntax: '<color>';  inherits: true; initial-value: #ff4245; }
@property --ah-danger-soft   { syntax: '<color>';  inherits: true; initial-value: rgba(255,66,69,0.15); }

/* Liquid Glass 玻璃层令牌同样注册：主题切换时玻璃填充 / 描边 / 高光随颜色体系
   一并插值，避免玻璃容器在过渡期出现新旧配色的割裂帧。 */
@property --ah-glass         { syntax: '<color>';  inherits: true; initial-value: rgba(89,87,85,0.62); }
@property --ah-glass-strong  { syntax: '<color>';  inherits: true; initial-value: rgba(40,40,40,0.87); }
@property --ah-glass-soft    { syntax: '<color>';  inherits: true; initial-value: rgba(89,87,85,0.38); }
@property --ah-glass-active  { syntax: '<color>';  inherits: true; initial-value: rgba(70,70,70,0.62); }
@property --ah-hover         { syntax: '<color>';  inherits: true; initial-value: rgba(255,255,255,0.10); }
@property --ah-active        { syntax: '<color>';  inherits: true; initial-value: rgba(255,255,255,0.17); }
@property --ah-rim           { syntax: '<color>';  inherits: true; initial-value: rgba(255,255,255,0.13); }
@property --ah-rim-strong    { syntax: '<color>';  inherits: true; initial-value: rgba(255,255,255,0.22); }
@property --ah-shine         { syntax: '<color>';  inherits: true; initial-value: rgba(255,255,255,0.22); }
@property --ah-field-inner   { syntax: '<color>';  inherits: true; initial-value: rgba(0,0,0,0.25); }
@property --ah-drop          { syntax: '<color>';  inherits: true; initial-value: rgba(0,0,0,0.06); }

/* 代码高亮令牌同样注册，否则主题切换时代码块颜色会瞬间跳变，
   与页面其余部分的 0.45s 过渡不一致（代码块面积大，跳变很显眼）。 */
@property --ah-code-bg   { syntax: '<color>';  inherits: true; initial-value: #111113; }
@property --ah-hl-kw     { syntax: '<color>';  inherits: true; initial-value: #f9a8d4; }
@property --ah-hl-str    { syntax: '<color>';  inherits: true; initial-value: #86efac; }
@property --ah-hl-num    { syntax: '<color>';  inherits: true; initial-value: #7dd3fc; }
@property --ah-hl-com    { syntax: '<color>';  inherits: true; initial-value: #6b6b70; }
@property --ah-hl-fn     { syntax: '<color>';  inherits: true; initial-value: #c4b5fd; }
@property --ah-hl-attr   { syntax: '<color>';  inherits: true; initial-value: #7dd3fc; }
@property --ah-hl-type   { syntax: '<color>';  inherits: true; initial-value: #5eead4; }
@property --ah-hl-tag    { syntax: '<color>';  inherits: true; initial-value: #86efac; }
@property --ah-hl-ins    { syntax: '<color>';  inherits: true; initial-value: #86efac; }
@property --ah-hl-ins-bg { syntax: '<color>';  inherits: true; initial-value: rgba(134,239,172,0.13); }
@property --ah-hl-del    { syntax: '<color>';  inherits: true; initial-value: #fda4af; }
@property --ah-hl-del-bg { syntax: '<color>';  inherits: true; initial-value: rgba(253,164,175,0.13); }

/* 门控过渡：仅 .ah-theme-anim 挂类期间（withThemeAnimation 的 600ms 窗口内）
   才启用颜色插值，避免首屏加载 / 无主题变更时产生多余过渡。
   过渡声明在 <html>（= 令牌实际变更的元素）上，消费方 var() 随帧重解析。 */
html.ah-theme-anim {
  transition:
    --ah-canvas        0.45s ease,
    --ah-surface-1     0.45s ease,
    --ah-surface-2     0.45s ease,
    --ah-surface-3     0.45s ease,
    --ah-skeleton-base 0.45s ease,
    --ah-skeleton-peak 0.45s ease,
    --ah-border        0.45s ease,
    --ah-text          0.45s ease,
    --ah-text-muted    0.45s ease,
    --ah-text-faint    0.45s ease,
    --ah-accent        0.45s ease,
    --ah-accent-strong 0.45s ease,
    --ah-accent-soft   0.45s ease,
    --ah-success       0.45s ease,
    --ah-success-soft  0.45s ease,
    --ah-warning       0.45s ease,
    --ah-warning-soft  0.45s ease,
    --ah-danger        0.45s ease,
    --ah-danger-soft   0.45s ease,
    --ah-scroll-shadow 0.45s ease,
    --ah-glass         0.45s ease,
    --ah-glass-strong  0.45s ease,
    --ah-glass-soft    0.45s ease,
    --ah-glass-active  0.45s ease,
    --ah-hover         0.45s ease,
    --ah-active        0.45s ease,
    --ah-rim           0.45s ease,
    --ah-rim-strong    0.45s ease,
    --ah-shine         0.45s ease,
    --ah-field-inner   0.45s ease,
    --ah-drop          0.45s ease;
}
:root {
${darkTokens}
}
:root[data-theme="dark"] {
${darkTokens}
}
:root[data-theme="light"] {
${lightTokens}
}
html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: var(--ah-canvas);
  color: var(--ah-text);
}

/* 移动端（窄屏或触屏）：全局隐藏滚动条 + 去除点击蓝色高亮（WebView 默认 :active）。
   - 滚动条：html/body（文档根，非 shadow）+ 任意滚动容器，三套语法并写。
   - 点击高亮：-webkit-tap-highlight-color: transparent 吃掉 Android WebView 默认蓝色圆。 */
@media (max-width: 900px), (pointer: coarse) {
  html, body, * {
    scrollbar-width: none;
    -ms-overflow-style: none;
  }
  ::-webkit-scrollbar,
  *::-webkit-scrollbar {
    display: none;
    width: 0;
    height: 0;
    background: transparent;
  }
  * {
    -webkit-tap-highlight-color: transparent;
  }
}

/* 移动端按钮胶囊化：外部组件库 @humuchen/mac-ui 的按钮圆角覆盖。
   为什么必须写在文档级（此处）而不是业务组件的 shadow 样式里：
   mac-ui 的按钮有两个来源，二者都不在业务组件的 shadow root 内 ——
   1) mac-confirm / mac-dialog 自带 footer 里的 mac-button（在库自身 shadow root 内）；
   2) ah-modal 通过 <div slot="footer"> 注入的 mac-button（被 slot 投影到 light DOM，
      最终作为 mac-confirm 的 light 子节点挂在 document 上）。
   故只能由文档级样式表命中其宿主元素。
   mac-ui 把 --{size}-button-radius 声明在自身 :host 内，外层普通声明无法覆盖，
   必须 !important（对影子宿主，外层 important 优先于影子树普通声明）。
   需要覆盖的是「按钮相关」令牌，而非底层的 --md-radius-md ——
   后者同时驱动输入框 / 菜单 / 卡片圆角，改它会连带圆掉非按钮元素：
   - --{sm|md|lg}-button-radius：mac-button（三个尺寸类会互相重指向，须全给）；
   - --md-confirm-btn-radius   ：mac-confirm 自带 footer 的 <button class="footer-btn">；
   - --md-modal-footer-btn-radius：mac-modal footer 同理（同一套库令牌，一并给上）；
   - --md-confirm/modal-footer-cancel-border：取消按钮的 0.5px 描边色 → 透明（去边框）。
   注：用 * 而非罗列 mac-* 标签名 —— 后者需逐一猜测库内组件名，漏一个即失效；
   自定义属性本就靠继承向下传递，写在通配选择器上最稳妥。 */
@media (max-width: 760px), (pointer: coarse) {
  * {
    --md-button-radius: 999px !important;
    --sm-button-radius: 999px !important;
    --lg-button-radius: 999px !important;
    --md-confirm-btn-radius: 999px !important;
    --md-modal-footer-btn-radius: 999px !important;
    --md-confirm-cancel-border: transparent !important;
    --md-modal-footer-cancel-border: transparent !important;
    --md-font-size-base: 14px !important;
    --md-modal-footer-btn-padding: 3.5px 18px !important;
    --md-confirm-dark-bg: var(--ah-surface-1)
  }
}
`;

/**
 * 主题偏好的 localStorage 键。
 * 导出原因：设置中心的「跟随系统」需要清除该键以回落到系统偏好（见 settings-center.ts）。
 */
export const THEME_STORAGE_KEY = 'ah-theme';

const STORAGE_KEY = THEME_STORAGE_KEY;

export function installThemeStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById('ah-theme')) return;
  const style = document.createElement('style');
  style.id = 'ah-theme';
  style.textContent = THEME_CSS;
  document.head.appendChild(style);
}

export function getTheme(): Theme {
  if (typeof document === 'undefined') return 'dark';
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  const stored =
    typeof localStorage !== 'undefined'
      ? (localStorage.getItem(STORAGE_KEY) as Theme | null)
      : null;
  if (stored === 'dark' || stored === 'light') return stored;
  if (
    typeof matchMedia !== 'undefined' &&
    matchMedia('(prefers-color-scheme: light)').matches
  )
    return 'light';
  return 'dark';
}

export function setTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  // 切换主题前挂过渡类、切换后 600ms 移除：整页颜色在 withThemeAnimation 窗口内平滑渐变。
  withThemeAnimation(() => {
    document.documentElement.setAttribute('data-theme', theme);
  });
  if (typeof localStorage !== 'undefined')
    localStorage.setItem(STORAGE_KEY, theme);
  syncNativeStatusBar(theme);
}

/**
 * 主题切换颜色过渡包装器：把「改 data-theme」这件事包在一个带过渡类的窗口里执行。
 *
 * 原理（配合 THEME_CSS）：
 *  - 进入时给 <html> 加 `.ah-theme-anim`（启用 `html.ah-theme-anim` 上的
 *    自定义属性 transition），再改 `data-theme`；
 *  - 浏览器对已注册（@property）的 `--ah-*` 自定义属性做 0.45s 插值，
 *    沿继承传到所有消费方（含 shadow DOM），实现整页平滑变色而非跳变；
 *  - 600ms 后移除过渡类，避免过渡状态常驻影响后续布局 / 动画。
 *
 * 旧引擎（不支持 @property / 自定义属性 transition）：类与规则均静默失效，
 * 退化为即时切换，无副作用。
 *
 * 供 setTheme 与 settings-center「跟随系统」分支共用 —— 后者绕过 setTheme
 * 直接写 data-theme，需单独调用本函数保持一致的过渡体验。
 */
export function withThemeAnimation(mutate: () => void): void {
  if (typeof document === 'undefined') return;
  // 原生壳（Capacitor APP）不走 @property 自定义属性过渡 —— APP 上切换主题会整页
  // 闪烁（用户实测反馈，桌面浏览器正常）。原因：
  //  1) `html.ah-theme-anim` 的过渡让浏览器对约 20 个**继承型**注册自定义属性逐帧插值，
  //     每一帧都要重算全文档所有 var(--ah-*) 消费方（含全部 shadow root）并重绘；
  //     桌面 Chrome 合成器扛得住，移动端 WebView 算力不足 → 掉帧 + 图块渐进绘制，
  //     视觉上就是新旧配色交错的「闪烁」而非平滑渐变。
  //  2) color-scheme 不在 @property 注册表里（不可插值），dark↔light 瞬间翻转：
  //     WebView 根层底色/原生绘制区域先跳到新配色，而颜色令牌还在半途 → 错色帧。
  //  3) APP 独有：过渡中途 syncNativeStatusBar 触发原生状态栏重绘，放大观感。
  // 替代方案（合成器友好）：瞬时切换 + 旧画布色幕布淡出 —— 唯一一次重绘被不透明
  // 幕布完全遮住，幕布淡出是纯 opacity 合成层动画，零重排零重绘。
  if (isNativeWebView()) {
    playNativeThemeCrossfade(mutate);
    return;
  }
  const root = document.documentElement;
  root.classList.add('ah-theme-anim');
  mutate();
  window.setTimeout(() => root.classList.remove('ah-theme-anim'), 600);
}

/** 原生 WebView（Capacitor APP）判定：webapp 不依赖 @capacitor/*，纯 Web 无此全局。 */
function isNativeWebView(): boolean {
  try {
    return !!(
      globalThis as unknown as {
        Capacitor?: { isNativePlatform?: () => boolean };
      }
    ).Capacitor?.isNativePlatform?.();
  } catch {
    return false;
  }
}

/**
 * APP 主题切换：瞬时切换 + 旧画布色幕布淡出（crossfade）。
 *  - 幕布用**旧** --ah-canvas 的字面量值（切换后 var() 会重新解析成新值，不能引用）；
 *  - mutate() 的那一次全文档重绘发生在幕布之下，任何错色/渐进绘制帧都被遮住；
 *  - 双 rAF 确认新主题首帧已实际绘制后再开始 0.28s 淡出（纯 opacity 合成动画）；
 *  - data-theme 未实际变化（如启动时 initTheme 幂等落值）→ 立即摘幕布，不闪不淡出。
 */
function playNativeThemeCrossfade(mutate: () => void): void {
  const root = document.documentElement;
  const prev = root.getAttribute('data-theme');
  const oldCanvas =
    getComputedStyle(root).getPropertyValue('--ah-canvas').trim() || '#0a0a0a';
  const veil = document.createElement('div');
  veil.setAttribute('data-ah-theme-veil', '');
  veil.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;pointer-events:none;' +
    `background:${oldCanvas};opacity:1;will-change:opacity;` +
    'transform:translateZ(0);transition:opacity 0.28s ease;';
  document.body.appendChild(veil);
  mutate();
  if (root.getAttribute('data-theme') === prev) {
    veil.remove();
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      veil.style.opacity = '0';
      window.setTimeout(() => veil.remove(), 340);
    });
  });
}

/**
 * 原生壳（Capacitor）下让系统状态栏图标跟随主题：
 *  - 深色主题 → `Style.Light`（浅色图标，配深色背景）；
 *  - 浅色主题 → `Style.Dark`（深色图标，配浅色背景）。
 * 背景：capacitor.config.ts 里 StatusBar 只能写一份**启动默认值**（写的是深色主题的
 * `style: 'LIGHT'`）；切到白色主题后 WebView 背景变浅而状态栏图标仍是白色，
 * 在 `overlaysWebView: true`（Android 16+ 强制 edge-to-edge）下就是「白字白底」，
 * 时间 / 电量等原生头部信息全部看不见 —— 用户实测反馈。故主题写入路径统一在此同步。
 * 约定：走全局 `window.Capacitor.Plugins`（webapp 不依赖 @capacitor/*），纯 Web 安全降级。
 *
 * 导出原因：settings-center 的「跟随系统」分支绕过 setTheme 直接写 data-theme（不落存储），
 * 需单独调用本函数保持状态栏同步；其余主题写入路径（initTheme / setTheme / toggleTheme）
 * 已在 setTheme 内统一覆盖，无需重复调用。
 */
export function syncNativeStatusBar(theme: Theme): void {
  try {
    type StatusBarLike = { setStyle(opts: { style: string }): Promise<void> };
    const cap = (
      globalThis as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          Plugins?: { StatusBar?: StatusBarLike };
        };
      }
    ).Capacitor;
    if (!cap?.isNativePlatform?.()) return;

    // native 端 StatusBar.setStyle(style) 实际语义（StatusBar.java:51）：
    //   style='DARK'  → setAppearanceLightStatusBars(false) → 深色背景 + 浅色图标（白字）→ 配深色主题
    //   style='LIGHT' → setAppearanceLightStatusBars(true)  → 浅色背景 + 深色图标（黑字）→ 配浅色主题
    // 因此 web 端映射：深色主题传 'DARK'，浅色主题传 'LIGHT'。
    const nativeStyle = theme === 'dark' ? 'DARK' : 'LIGHT';
    if (!cap.Plugins?.StatusBar) {
      // 首屏：initTheme 可能先于 Capacitor 桥注册完成而执行（isNativePlatform
      // 已为 true 但 Plugins.StatusBar 尚未注入）。短延迟重试 3 次（200ms 间隔），
      // 避免首次同步被静默吞掉 → 黑主题状态栏停在系统默认黑图标。
      let tries = 0;
      const retry = (): void => {
        if (tries++ >= 3) return;
        const bar = (
          globalThis as unknown as {
            Capacitor?: { Plugins?: { StatusBar?: StatusBarLike } };
          }
        ).Capacitor?.Plugins?.StatusBar;
        if (!bar) {
          window.setTimeout(retry, 200);
          return;
        }
        void bar.setStyle({ style: nativeStyle });
      };
      window.setTimeout(retry, 200);
      return;
    }
    void cap.Plugins.StatusBar.setStyle({ style: nativeStyle });
  } catch {
    /* 插件桥不可用 / 桥调用失败：状态栏保持启动配置，不影响页面功能 */
  }
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === 'dark' ? 'light' : 'dark';
  setTheme(next);
  return next;
}

/** 应用启动时调用：装好主题样式并依据存储 / 系统偏好落到 <html data-theme>。 */
export function initTheme(): void {
  installThemeStyles();
  setTheme(getTheme());
}

// ─── P3-1 品牌位应用 ──────────────────────────────────────────────────────────

export interface BrandConfig {
  productName: string;
  logoUrl?: string;
  faviconUrl?: string;
  primaryColor?: string;
  loginTagline?: string;
  footer?: string;
}

export const BRAND_DEFAULT: BrandConfig = {
  productName: 'Agent Harness',
  primaryColor: '#0a84ff',
  loginTagline: '编排、运行、观测 — 你的每一个 AI Agent',
  footer: 'Agent Harness 2026 · 私有化部署就绪'
};

/** 把品牌 primaryColor 写入 CSS 变量 --ah-accent，替换当前主题色。 */
export function applyBrand(cfg: BrandConfig): void {
  if (!cfg.primaryColor) return;
  const root = document.documentElement;
  // 写入 --ah-accent 及其强弱变体，覆盖主题默认
  root.style.setProperty('--ah-accent', cfg.primaryColor);
  // 推导 --ah-accent-strong（+20% 亮度）
  const strong = lightenHex(cfg.primaryColor, 0.2);
  if (strong) root.style.setProperty('--ah-accent-strong', strong);
  // 推导 --ah-accent-soft（透明版本）
  root.style.setProperty('--ah-accent-soft', hexToRgba(cfg.primaryColor, 0.15));
}

/** 简单 Hex 亮度调整（用于推导 accent-strong）。 */
function lightenHex(hex: string, pct: number): string | null {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return null;
  const num = parseInt(clean, 16);
  const r = Math.min(255, ((num >> 16) + Math.floor(255 * pct)) | 0);
  const g = Math.min(255, (((num >> 8) & 0xff) + Math.floor(255 * pct)) | 0);
  const b = Math.min(255, ((num & 0xff) + Math.floor(255 * pct)) | 0);
  return `rgb(${r}, ${g}, ${b})`;
}

/** Hex 转 rgba() 字符串。 */
function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(10, 132, 255, ${alpha})`; // Glisse 默认蓝
}

/** 启动时加载品牌配置并应用。 */
export async function initBrand(): Promise<BrandConfig> {
  try {
    const res = await fetch('/api/brand', { credentials: 'same-origin' });
    if (res.ok) {
      const cfg = (await res.json()) as BrandConfig;
      applyBrand(cfg);
      // 设置 favicon
      if (cfg.faviconUrl) {
        const link =
          document.querySelector('link[rel="icon"]') ||
          document.createElement('link');
        link.setAttribute('rel', 'icon');
        link.setAttribute('href', cfg.faviconUrl);
        document.head.appendChild(link);
      }
      return cfg;
    }
  } catch {
    // 网络错误或脱机 → 使用默认品牌
  }
  applyBrand(BRAND_DEFAULT);
  return BRAND_DEFAULT;
}

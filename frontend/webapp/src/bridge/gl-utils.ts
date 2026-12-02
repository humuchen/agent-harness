/**
 * Svelte → React 桥接工具集（glisse 接入）
 * ---------------------------------------------------------------
 * htmlIcon(svg)：把 Svelte 模板里的 SVG 标记字符串转成 ReactNode，
 * 供 glisse 组件的 icon / ToolbarItem.icon / TabBarItem.icon 等使用。
 * React 不接受 HTML 字符串作为元素，故用 dangerouslySetInnerHTML 的
 * 函数组件承载（每次调用返回新组件类型，调用侧应缓存结果避免重挂载）。
 *
 * glisse 图标的着色走 currentColor：SVG 标记需 stroke="currentColor"
 * / fill="none"（项目现有 SVG 已是此风格）。
 */
import { createElement, type ReactNode } from 'react';

/** 预构建的 ReactNode 图标（同一 SVG 复用同一实例）。 */
export function htmlIcon(svg: string): ReactNode {
  return createElement('span', {
    className: 'gl-html-icon',
    style: { display: 'inline-flex', width: '1em', height: '1em' },
    dangerouslySetInnerHTML: { __html: svg },
    'aria-hidden': true
  });
}

/** 缓存版：同一段 SVG 字符串只构建一次 ReactNode（作为依赖数组友好的稳定引用）。 */
const iconCache = new Map<string, ReactNode>();
export function icon(svg: string): ReactNode {
  let n = iconCache.get(svg);
  if (!n) {
    n = htmlIcon(svg);
    iconCache.set(svg, n);
  }
  return n;
}

/** 常用图标 SVG（与项目内现有描边风格一致，stroke=currentColor）。 */
export const ICONS = {
  logo: '<svg viewBox="0 0 100 100" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M50 6 L84 20 L50 34 L16 20 Z"/><path d="M50 36 L84 50 L50 64 L16 50 Z"/><path d="M50 66 L84 80 L50 94 L16 80 Z"/></svg>',
  sidebar: '<svg viewBox="0 0 16 14" width="16" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="0.8" y="0.8" width="14.4" height="12.4" rx="2.4"/><path d="M5.4 0.8v12.4"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  menu: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></svg>',
  chat: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 1 0-3.1 6.3L21 20l-.9-3.2A8 8 0 0 0 21 12z"/><path d="M8 11h8M8 14h5"/></svg>',
  grid: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/></svg>',
  puzzle: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M10 4h4v3a2 2 0 1 0 3 3h3v4h-3a2 2 0 1 0-3 3v3h-4v-3a2 2 0 1 0-3-3H4v-4h3a2 2 0 1 0 3-3V4z"/></svg>',
  user: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.6-3.5 4.5-5 8-5s6.4 1.5 8 5"/></svg>'
} as const;

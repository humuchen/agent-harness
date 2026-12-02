/**
 * vitest 全局测试环境垫片（jsdom 补齐）
 * -------------------------------------------------------------------
 * glisse（Liquid Glass for React）运行时依赖两类 jsdom 未实现的 API：
 *  1. matchMedia —— 侧栏折叠断点 / prefers-color-scheme 监听；
 *  2. HTMLCanvasElement.getContext('2d') —— paintRim 用 canvas 绘制玻璃
 *     rim 贴图（refraction 管线的一部分）。jsdom 的 getContext 返回 null
 *     且打印 Not implemented，glisse 拿 null 后抛错 → React 整树卸载。
 *
 * 这里给最小可用的 stub：canvas 2D context 全方法空实现 + 渐变/像素
 * 数据占位。测试环境不校验像素，只需不抛错、让组件树正常提交。
 */
import { beforeEach } from 'vitest';

type AnyRecord = Record<string, unknown>;

/** 2D context stub：所有绘制方法 no-op，度量/像素返回占位。 */
function makeCtx2d(canvas: HTMLCanvasElement): AnyRecord {
  const gradient = {
    addColorStop: () => {},
    colorStops: []
  };
  return {
    canvas,
    // 状态
    save: () => {},
    restore: () => {},
    translate: () => {},
    scale: () => {},
    rotate: () => {},
    setTransform: () => {},
    resetTransform: () => {},
    // 绘制
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    drawImage: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    arcTo: () => {},
    ellipse: () => {},
    rect: () => {},
    bezierCurveTo: () => {},
    quadraticCurveTo: () => {},
    fill: () => {},
    stroke: () => {},
    clip: () => {},
    // 渐变/图案
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createConicGradient: () => gradient,
    createPattern: () => null,
    // 像素
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(Math.max(0, w * h * 4)),
      width: w,
      height: h
    }),
    putImageData: () => {},
    createImageData: (w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h
    }),
    // 文本
    measureText: (t: string) => ({ width: t.length * 7 }),
    fillText: () => {},
    strokeText: () => {}
  };
}

/** 安装 canvas 2D stub（幂等）。 */
function installCanvasStub(): void {
  if (typeof HTMLCanvasElement === 'undefined') return;
  const proto = HTMLCanvasElement.prototype as unknown as AnyRecord;
  if (proto.__ahCtxStubbed) return;
  const original = proto.getContext;
  proto.getContext = function getContext(this: HTMLCanvasElement, type: string) {
    if (type === '2d') return makeCtx2d(this);
    // WebGL 等：返回 null（glisse 在无 WebGL 时有降级路径）
    try {
      return original?.call(this, type) ?? null;
    } catch {
      return null;
    }
  } as unknown as typeof proto.getContext;
  proto.__ahCtxStubbed = true;
}

/** 安装 matchMedia stub（幂等；已在测试文件内 stub 的场景会被跳过）。 */
function installMatchMediaStub(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as AnyRecord;
  if (typeof w.matchMedia === 'function') return;
  const listeners: Array<() => void> = [];
  let matches = false;
  const mql = () =>
    ({
      get matches() {
        return matches;
      },
      media: '',
      onchange: null,
      addEventListener: (_t: string, fn: () => void) => listeners.push(fn),
      removeEventListener: (_t: string, fn: () => void) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
      addListener: (fn: () => void) => listeners.push(fn),
      removeListener: (fn: () => void) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
      dispatchEvent: () => {
        for (const fn of listeners.slice()) fn();
        return true;
      }
    }) as unknown as MediaQueryList;
  w.matchMedia = ((q: string) => {
    void q;
    return mql();
  }) as unknown as typeof matchMedia;
}

/**
 * jsdom 未实现 HTMLDialogElement.showModal/show/close ——
 * glisse Dialog/Modal/Sheet 在 open 的 effect 里调 showModal()，
 * 方法缺失 → effect 抛错 → React 整树卸载。补齐为最小语义实现：
 * open 属性切换 + close 事件。
 */
function installDialogStub(): void {
  if (typeof HTMLDialogElement === 'undefined') return;
  const proto = HTMLDialogElement.prototype as unknown as AnyRecord;
  if (typeof proto.showModal === 'function') return;
  proto.show = function show(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

installCanvasStub();
installMatchMediaStub();
installDialogStub();

// jsdom 的 ResizeObserver / IntersectionObserver 也常被 UI 库探测：给空壳兜底
if (typeof (globalThis as AnyRecord).ResizeObserver === 'undefined') {
  (globalThis as AnyRecord).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}
if (typeof (globalThis as AnyRecord).IntersectionObserver === 'undefined') {
  (globalThis as AnyRecord).IntersectionObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  };
}

beforeEach(() => {
  // 每个用例前确保垫片仍在（个别用例会删除 matchMedia 模拟旧浏览器）
  installCanvasStub();
  installMatchMediaStub();
  installDialogStub();
});

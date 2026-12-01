/**
 * 插件加载器（P1.③ 插件框架骨架 + P3 业务插件契约）。
 *
 * 生命周期：install → enable →（run）→ disable / upgrade / uninstall。
 * 骨架层聚焦「清单 → AgentCard 注册」这一核心闭环，让插件能力无缝进入既有的路由/编排/隔离体系：
 * - install / installModule：登记（默认 disabled，不立即暴露给 router）。installModule 额外持有
 *   代码形态的 PluginModule（生命周期钩子），install 仅持清单（远端/静态声明式插件）。
 * - enable：先隔离钩子（若有）→ 注入 PluginContext 并调用模块 setup(ctx)/onStart(ctx) →
 *   把 manifest.capabilities 转成 AgentCard 注册进 Registry（可被选中执行）。
 * - disable：调用模块 onStop(ctx)（若有）→ 从 Registry 注销。
 * - uninstall：onStop（若仍 enabled）→ onUnload(ctx) 清理全部副作用 → 移出进程。
 * - upgrade：替换 manifest（版本须一致 id），按原启用态重注册。
 *
 * 非侵入式关键：业务插件**只通过 PluginContext 调用 core 已导出的公共 API**，绝不直接 import/修改
 * core 源码；server / web 宿主由运行时注入（PluginContext.server / PluginContext.web，可选）。
 */

import { type AgentCard } from '../agents/types.js';
import { AgentRegistry } from '../agents/registry.js';
import type { AgentStore } from '../agents/store.js';
import { VolatileAgentStore } from '../agents/store.js';
import type { PluginManifest } from './manifest.js';
import { PluginRegistryClient, type RegistryEntry } from './registry.js';
import { verifyManifest, type SigScheme } from './signature.js';
import type { PluginModule } from './module.js';
import { validatePluginManifest } from './manifest.js';

// ---------------------------------------------------------------------------
// P2-10 本地插件 sidecar 签名校验（热重载供应链闭合）。
//
// 背景：installFromRegistry（远程 registry 路径）已验签，但本地 pluginDir 的
// 热重载（_reloadFromDir / startHotReload 初始扫描）直接 install/upgrade，
// 不做任何完整性校验——pluginDir 可写时（共享卷 / 容器挂载 / 被入侵的插件进程）
// 篡改 manifest.json 即可注入恶意能力。本函数以 sidecar `manifest.json.sig`
// + 配置的验签密钥闭合该面：有 sig 文件且配了密钥 → 强校验，失败即拒绝；
// 无 sig 文件 → 允许（本地可信目录向后兼容）；有 sig 但无密钥 → 允许但告警。
// ---------------------------------------------------------------------------

/** 本地签名校验结果。 */
export type LocalSigOutcome = 'no-sig' | 'verified' | 'failed' | 'no-key';

export interface LocalSigResult {
  outcome: LocalSigOutcome;
  /** 非 ok 时的原因（供告警/日志）。 */
  reason?: string;
}

/** 从 env / opts 解析验签密钥与方案。 */
function resolveSignConfig(opts?: {
  signKey?: string;
  signPubkey?: string;
  scheme?: SigScheme;
}): { key: string; scheme: SigScheme } | null {
  const scheme =
    opts?.scheme ??
    (process.env.PLUGIN_SIGN_SCHEME as SigScheme | undefined) ??
    'hmac';
  const key =
    opts?.signKey ??
    opts?.signPubkey ??
    process.env.PLUGIN_SIGN_KEY ??
    process.env.PLUGIN_SIGN_PUBKEY ??
    '';
  if (!key) return null;
  return { key, scheme };
}

/**
 * 校验本地插件的 sidecar 签名。
 * @param manifest 已解析的清单
 * @param manifestPath manifest.json 的绝对路径（sidecar = manifestPath + '.sig'）
 * @param opts 可选：注入密钥/方案（测试用）；缺省读 env
 */
export function verifyLocalPluginSignature(
  manifest: PluginManifest,
  manifestPath: string,
  opts?: { signKey?: string; signPubkey?: string; scheme?: SigScheme }
): LocalSigResult {
  const sigPath = manifestPath + '.sig';
  let sigContent: string;
  try {
    // 同步读取：调用点（_reloadFromDir）本身就是同步 readdir 循环内的同步 fs 调用。
    sigContent = require('fs').readFileSync(sigPath, 'utf8').trim();
  } catch {
    // 无 sidecar 签名文件：本地可信目录向后兼容，允许加载。
    return { outcome: 'no-sig' };
  }
  const cfg = resolveSignConfig(opts);
  if (!cfg) {
    return {
      outcome: 'no-key',
      reason: `manifest.json.sig 存在但未配置验签密钥（PLUGIN_SIGN_KEY / PLUGIN_SIGN_PUBKEY）；已放行但建议配置密钥以启用校验`,
    };
  }
  const ok = verifyManifest(manifest, sigContent, cfg.key, cfg.scheme);
  return ok
    ? { outcome: 'verified' }
    : { outcome: 'failed', reason: `签名校验失败（scheme=${cfg.scheme}）：清单可能被篡改` };
}
import {
  type PluginContext,
  type PluginLogger,
  type ServerExtensionHost,
  type ServerExtension,
  type WebExtensionHost,
  type PluginUIView,
  type PluginEventListener,
  type PluginEvent,
  type PluginEventFilter,
  getPluginToolRegistry,
} from './context.js';
import { getIntentRouter } from '../router/intent.js';
import { ToolRegistry, type ToolFn } from '../tools.js';
import { DagEngine } from '../workflow/engine.js';
import type { StepExecutor } from '../workflow/engine.js';
import type { WorkflowDef } from '../workflow/types.js';
import { HttpA2ATransport } from '../a2a/transport.js';
import type { TaskEnvelope, TaskResult } from '../a2a/types.js';
import { getProcessCronScheduler } from '../cron/scheduler.js';
import {
  shouldUseWorkerSandbox,
  startWorkerSandbox,
  stopWorkerSandbox,
} from './worker-sandbox.js';
import { structLog, emitAlert } from '../telemetry.js';
import { createRequire } from 'node:module';

// ESM 产物：经 createRequire 保留同步读取 manifest.json 的 fs/path 懒加载语义。
const require = createRequire(import.meta.url);

/** 插件生命周期状态。 */
export type PluginState = 'installed' | 'enabled' | 'disabled';

/** 插件登记记录。 */
export interface PluginRecord {
  manifest: PluginManifest;
  state: PluginState;
  installedAt: number;
  upgradedAt?: number;
}

export interface PluginLoaderOptions {
  /** 注入 registry（测试用独立实例；缺省用共享单例 getAgentRegistry）。 */
  registry?: AgentRegistry;
  /** 注入 AgentStore（仅当未注入 registry 时生效，构造本地 registry 用）。 */
  store?: AgentStore;
  /**
   * 隔离加载钩子（P2 真实 worker/OS 沙箱加载点）。启用插件前调用一次；
   * 传入 manifest（含 entry），返回即视为「已隔离加载」。骨架层缺省为 no-op。
   */
  sandbox?: (manifest: PluginManifest) => Promise<void> | void;
  /** 服务端扩展宿主（server 注入，插件据此挂载 HTTP 路由/事件钩子）。 */
  serverHost?: ServerExtensionHost;
  /** 前端扩展宿主（webapp 启动时调用一次）。 */
  webHost?: WebExtensionHost;
  /**
   * 插件目录路径（可选）；配置后启用文件系统监听，修改 manifest.json 自动 reload。
   * 文件变更事件触发 installModule；disable 状态插件不启用（仅安装）。
   */
  pluginDir?: string;
  /**
   * 额外透传给插件的 env 变量名（在基础白名单与 PLUGIN_ / AH_PLUGIN_ 前缀之外）。
   * 宿主为兼容既有插件按需声明（如捆绑插件消费的 HARNESS_BASE_URL / OPEN_API_KEY）。
   */
  envAllowlist?: string[];
}

// ---------------------------------------------------------------------------
// 插件环境变量白名单（插件隔离 P2 前置步：收敛密钥泄露面）。
//
// 此前 buildContext 直接注入 `env: process.env` —— 插件与宿主同进程运行，
// 可读到 ADMIN_API_KEY、LLM Key 等全部宿主凭据。现改为白名单子集：
// - 基础部署元信息（不含凭据）无条件放行；
// - `PLUGIN_*` / `AH_PLUGIN_*` 前缀变量视为插件专属配置位；
// - `PLUGIN_ENV_EXTRA`（逗号分隔变量名）显式追加白名单；
// - `PLUGIN_ENV_FULL=on|1|true` 为逃逸舱口：恢复全量透传，但打 warn 留痕，
//   仅限完全可信的插件与部署形态使用。
// ---------------------------------------------------------------------------

/** 无条件注入的基础变量（部署元信息，不含凭据）。 */
const PLUGIN_ENV_BASE = new Set([
  'NODE_ENV',
  'PORT',
  'HOST',
  'HOSTNAME',
  'LOG_LEVEL',
  'TZ',
  'LANG',
  /** 插件 A2A 派发的缺省目标（loader 自身 a2a.send 依赖）。 */
  'AGENT_A2A_BASE_URL',
]);

/** 允许透传给插件的变量名前缀。 */
const PLUGIN_ENV_PREFIXES = ['PLUGIN_', 'AH_PLUGIN_'];

/**
 * 解析注入给插件的环境变量视图（白名单子集）。
 * 独立导出便于测试；`processEnv` 参数便于用例注入伪 env。
 */
export function resolvePluginEnv(
  processEnv: NodeJS.ProcessEnv = process.env,
  extraAllowlist?: string[]
): NodeJS.ProcessEnv {
  const full = String(processEnv.PLUGIN_ENV_FULL ?? '').trim().toLowerCase();
  if (full === 'on' || full === '1' || full === 'true') {
    structLog('warn', '[plugin] PLUGIN_ENV_FULL=on：插件将看到完整 process.env（可能含密钥），仅限可信环境使用');
    return processEnv;
  }
  const extra = [
    ...String(processEnv.PLUGIN_ENV_EXTRA ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    ...(extraAllowlist ?? []),
  ];
  const allow = new Set([...PLUGIN_ENV_BASE, ...extra]);
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(processEnv)) {
    if (v === undefined) continue;
    if (allow.has(k) || PLUGIN_ENV_PREFIXES.some((p) => k.startsWith(p))) out[k] = v;
  }
  return out;
}

/**
 * 事件过滤匹配：types 匹配 e.type；agentIds 匹配 e.agentId（事件 payload 携带时）。
 * 缺省（无 filter 或字段为空）接收全部 —— 向后兼容既有 `on(l)` 无 opts 调用。
 */
function matchesEventFilter(e: PluginEvent, filter: PluginEventFilter): boolean {
  if (filter.types && filter.types.length > 0 && !filter.types.includes(e.type)) {
    return false;
  }
  if (filter.agentIds && filter.agentIds.length > 0) {
    const aid = e.agentId;
    if (typeof aid !== 'string' || !filter.agentIds.includes(aid)) return false;
  }
  return true;
}

export class PluginLoader {
  private readonly plugins = new Map<string, PluginRecord>();
  private readonly modules = new Map<string, PluginModule>();
  private readonly contexts = new Map<string, PluginContext>();
  private readonly eventListeners = new Set<{
    listener: PluginEventListener;
    filter?: PluginEventFilter;
  }>();
  private readonly pluginDir?: string;
  private watchHandle?: ReturnType<typeof import('node:fs').watchFile>;
  /**
   * 插件经 ctx.server / ctx.web 注册的视图/路由注销句柄（按 pluginId 收集）。
   * disable 时对称调用，使「停用」真正生效：已禁用插件的看板 Tab 与 HTTP 路由不再暴露。
   */
  private readonly hostUnregs = new Map<string, Array<() => void>>();
  /**
   * 插件经 ctx.cron 注册的周期任务注销句柄（按 pluginId 收集）。
   * disable/uninstall 时框架自动停止该插件的全部周期任务（中期：框架级 cron）。
   */
  private readonly cronUnregs = new Map<string, Array<() => void>>();
  private readonly registry: AgentRegistry;
  private readonly sandbox?: (manifest: PluginManifest) => Promise<void> | void;
  private readonly envAllowlist?: string[];
  private serverHost?: ServerExtensionHost;
  private webHost?: WebExtensionHost;
  /**
   * P2 插件资源配额：按插件 id 记录当前 run 内的调用计数（run 维度，随 run 结束重置）。
   * maxCallsPerRun 配置的插件，超过上限的调用被拒绝。
   */
  private readonly callCounts = new Map<string, number>();

  constructor(opts: PluginLoaderOptions = {}) {
    this.registry = opts.registry ?? new AgentRegistry();
    this.sandbox = opts.sandbox;
    this.serverHost = opts.serverHost;
    this.webHost = opts.webHost;
    this.pluginDir = opts.pluginDir;
    this.envAllowlist = opts.envAllowlist;
  }

  /** 注入服务端扩展宿主（server 启动时调用一次）。 */
  setServerHost(host: ServerExtensionHost): void {
    this.serverHost = host;
  }

  /** 注入前端扩展宿主（webapp 启动时调用一次）。 */
  setWebHost(host: WebExtensionHost): void {
    this.webHost = host;
  }

  /**
   * 启动插件目录热加载监听（可选，由调用方在 server 启动后显式调用）。
   * 监听 pluginDir 下所有 manifest.json，变更时 reload；
   * 已 enable 的插件自动重新启用，新增插件登记为 disabled。
   */
  async startHotReload(): Promise<void> {
    if (!this.pluginDir) return;
    const { watchFile, existsSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');

    // 初始扫描：一次性安装目录内所有 manifest.json
    if (existsSync(this.pluginDir)) {
      for (const entry of readdirSync(this.pluginDir)) {
        const dirPath = join(this.pluginDir, entry);
        const manifestPath = join(dirPath, 'manifest.json');
        if (existsSync(manifestPath)) {
          try {
            const raw = JSON.parse(require('fs').readFileSync(manifestPath, 'utf8'));
            // P2-10：sidecar 签名校验。失败即跳过（不 install），其余放行。
            const sig = verifyLocalPluginSignature(raw, manifestPath);
            if (sig.outcome === 'failed') {
              structLog('warn', '[plugin] 热加载签名校验失败，已拒绝安装', {
                manifestPath,
                id: raw?.id,
                reason: sig.reason,
              });
              continue;
            }
            if (sig.outcome === 'no-key') {
              structLog('warn', `[plugin] ${raw?.id ?? '?'}: ${sig.reason}`);
            }
            await this.install(raw);
          } catch {
            // 跳过无效 manifest
          }
        }
      }
    }

    // 文件变更监听（毫秒级节流）
    let lastChange = 0;
    const throttled = () => {
      const now = Date.now();
      if (now - lastChange < 1000) return;
      lastChange = now;
      this._reloadFromDir();
    };

    const reload = this._reloadFromDir.bind(this);
    watchFile(this.pluginDir, { interval: 500 }, () => {
      throttled();
    });
  }

  private async _reloadFromDir(): Promise<void> {
    if (!this.pluginDir) return;
    const { existsSync, readdirSync } = require('node:fs');
    const { join } = require('node:path');
    if (!existsSync(this.pluginDir)) return;
    for (const entry of readdirSync(this.pluginDir)) {
      const manifestPath = join(this.pluginDir, entry, 'manifest.json');
      if (!existsSync(manifestPath)) continue;
      try {
        const raw = JSON.parse(require('fs').readFileSync(manifestPath, 'utf8'));
        // P2-10：sidecar 签名校验。失败即跳过（不 install/upgrade），其余放行。
        const sig = verifyLocalPluginSignature(raw, manifestPath);
        if (sig.outcome === 'failed') {
          structLog('warn', '[plugin] 热重载签名校验失败，已拒绝升级/安装', {
            manifestPath,
            id: raw?.id,
            reason: sig.reason,
          });
          continue;
        }
        if (sig.outcome === 'no-key') {
          structLog('warn', `[plugin] ${raw?.id ?? '?'}: ${sig.reason}`);
        }
        const existing = this.plugins.get(raw.id);
        if (existing) {
          await this.upgrade(raw.id, raw);
        } else {
          await this.install(raw);
        }
      } catch {
        // 跳过无效文件
      }
    }
  }

  /** 列出全部已安装插件。 */
  list(): PluginRecord[] {
    return [...this.plugins.values()];
  }

  /**
   * 广播一条事件给所有插件事件订阅者（ctx.events.on）。
   * 与 ctx.events.emit 的区别：只走监听器，不再调用 emitAlert，避免桥接场景下重复告警。
   * 平台侧（runner）把核心 harness 运行事件经此方法桥接进插件总线，使插件能订阅
   * run:start / run:end 等运行时事件（如客服对话记录），全程无业务耦合。
   */
  broadcast(e: PluginEvent): void {
    for (const { listener, filter } of this.eventListeners) {
      if (filter && !matchesEventFilter(e, filter)) continue;
      try {
        void listener(e);
      } catch {
        /* 单个监听器异常不影响其它 */
      }
    }
  }

  /** 取单个插件记录。 */
  get(id: string): PluginRecord | undefined {
    return this.plugins.get(id);
  }

  /**
   * 从远程 registry 拉取并安装插件（P2.b 插件市场）。
   * - 拉取清单 + 签名；当 `verifySecret` 给定时执行签名校验（HMAC/Ed25519），验签失败抛错；
   * - 解析目标版本（默认 latest）；依赖解析通过后登记（默认 disabled）；
   * - 若 `autoEnable` 为 true，安装后立即启用（经 sandbox 隔离钩子 + 注册 AgentCard）。
   * 本地 install() 路径完全不变，本方法仅扩展「远程拉取」入口。
   */
  async installFromRegistry(
    client: PluginRegistryClient,
    registryUrl: string,
    id: string,
    version?: string,
    opts: { verifySecret?: string; scheme?: 'hmac' | 'ed25519'; autoEnable?: boolean } = {}
  ): Promise<PluginRecord> {
    const entry: RegistryEntry = await client.get(registryUrl, id, version);
    if (opts.verifySecret) {
      const ok = verifyManifest(
        entry.manifest,
        entry.signature ?? '',
        opts.verifySecret,
        opts.scheme ?? 'hmac'
      );
      if (!ok) throw new Error(`plugin "${id}" signature verification failed`);
    }
    const rec = await this.install(entry.manifest);
    if (opts.autoEnable) await this.enable(id);
    return rec;
  }

  /** 安装：清单校验 + 依赖解析通过后登记，默认 disabled（不暴露于路由）。 */
  async install(manifest: PluginManifest): Promise<PluginRecord> {
    const errors = validatePluginManifest(manifest);
    if (errors.length > 0) {
      throw new Error(
        `plugin "${manifest.id}": manifest validation failed:\n` +
          errors.map((e) => `  - ${e.field}: ${e.message}`).join('\n')
      );
    }
    if (this.plugins.has(manifest.id)) {
      throw new Error(`plugin already installed: ${manifest.id}`);
    }
    this.resolveDependencies(manifest);
    const rec: PluginRecord = { manifest, state: 'disabled', installedAt: Date.now() };
    this.plugins.set(manifest.id, rec);
    return rec;
  }

  /**
   * 安装一个代码形态的插件模块（非侵入式主入口）。持有 PluginModule 生命周期钩子，
   * 登记为 disabled；后续 enable() 时注入 PluginContext 并调用 setup/onStart。
   */
  async installModule(mod: PluginModule): Promise<PluginRecord> {
    const manifest = mod.manifest;
    const errors = validatePluginManifest(manifest);
    if (errors.length > 0) {
      throw new Error(
        `plugin "${manifest.id}": manifest validation failed:\n` +
          errors.map((e) => `  - ${e.field}: ${e.message}`).join('\n')
      );
    }
    if (this.plugins.has(manifest.id)) {
      throw new Error(`plugin already installed: ${manifest.id}`);
    }
    this.resolveDependencies(manifest);
    this.modules.set(manifest.id, mod);
    const rec: PluginRecord = { manifest, state: 'disabled', installedAt: Date.now() };
    this.plugins.set(manifest.id, rec);
    return rec;
  }

  /** 启用：先隔离加载（若有 sandbox 钩子）→ 注入上下文 + 调模块 setup/onStart → 注册 AgentCard。 */
  async enable(id: string): Promise<PluginRecord> {
    const rec = this.require(id);
    if (rec.state === 'enabled') return rec;
    // P2 插件资源配额：每次启用即开启新的配额窗口（等价于 run 维度重置）。
    this.callCounts.set(id, 0);
    if (this.sandbox) await this.sandbox(rec.manifest);
    const ctx = this.buildContext(rec);
    const mod = this.modules.get(id);
    if (mod) {
      await mod.setup?.(ctx);
      this.mergePluginTools(rec, ctx);
      await mod.onStart?.(ctx);
    }
    // 长期（插件沙箱）：entry + isolation ≠ none 的清单 → tools-only worker 隔离形态
    //（worker 加载失败 fail-fast，enable 回滚；disable/uninstall 时 stopWorkerSandbox）。
    if (shouldUseWorkerSandbox(rec.manifest)) {
      await startWorkerSandbox(rec.manifest, ctx.tools, { envAllowlist: this.envAllowlist });
      this.mergePluginTools(rec, ctx);
      structLog('info', `[plugin:${id}] worker sandbox enabled (tools-only)`);
    }
    await this.registry.register(this.toAgentCard(rec.manifest));
    rec.state = 'enabled';
    return rec;
  }

  /** 停用：调用模块 onStop（若有）→ 对称撤回插件注册的视图/路由 → 从共享插件工具表移除工具 → 从 Registry 注销。 */
  async disable(id: string): Promise<PluginRecord> {
    const rec = this.require(id);
    if (rec.state === 'enabled') {
      const ctx = this.contexts.get(id);
      const mod = this.modules.get(id);
      if (ctx && mod) {
        try {
          await mod.onStop?.(ctx);
        } catch {
          /* 模块停用异常不阻断注销 */
        }
      }
      // 对称撤回该插件经 ctx.web / ctx.server 注册的视图/路由：
      // 「停用」不仅注销 AgentCard，还应让已禁用插件的看板 Tab 与 HTTP 路由不再暴露，
      // 否则 /api/plugins 仍会渲染其看板、对外仍可调其路由。
      this.unregisterHosts(id);
      // 框架级 cron：停用插件时自动停止其全部周期任务（防幽灵任务继续跑）。
      this.stopCronJobs(id);
      // 插件沙箱：停用即终止 worker（挂起调用拒绝，防幽灵执行）。
      stopWorkerSandbox(id);
      this.unmergePluginTools(rec);
      await this.registry.deregister(id);
      rec.state = 'disabled';
      // P2 插件资源配额：禁用即清空配额窗口。
      this.callCounts.delete(id);
    }
    return rec;
  }

  /** 卸载：先停用（若仍 enabled）→ 调 onUnload 清理副作用 → 移出进程。 */
  async uninstall(id: string): Promise<PluginRecord> {
    const rec = this.require(id);
    if (rec.state === 'enabled') await this.disable(id);
    const ctx = this.contexts.get(id);
    const mod = this.modules.get(id);
    if (ctx && mod) {
      try {
        await mod.onUnload?.(ctx);
      } catch {
        /* 卸载清理异常不阻断卸载 */
      }
    }
    this.modules.delete(id);
    this.contexts.delete(id);
    this.plugins.delete(id);
    return rec;
  }

  /** 升级：替换 manifest 并按原启用态重注册（版本/id 须一致）。 */
  async upgrade(id: string, manifest: PluginManifest): Promise<PluginRecord> {
    const rec = this.require(id);
    if (manifest.id !== id) throw new Error(`upgrade manifest id mismatch: ${manifest.id} != ${id}`);
    // 防御性校验：upgrade 入口来自 HTTP/registry，不能假定调用方已校验。
    const errors = validatePluginManifest(manifest);
    if (errors.length > 0) {
      throw new Error(
        `plugin "${manifest.id}": manifest validation failed:\n` +
          errors.map((e) => `  - ${e.field}: ${e.message}`).join('\n')
      );
    }
    this.resolveDependencies(manifest);
    const wasEnabled = rec.state === 'enabled';
    if (wasEnabled) await this.disable(id);
    rec.manifest = manifest;
    rec.upgradedAt = Date.now();
    rec.state = 'disabled';
    if (wasEnabled) {
      if (this.sandbox) await this.sandbox(manifest);
      await this.registry.register(this.toAgentCard(manifest));
      rec.state = 'enabled';
    }
    return rec;
  }

  /** 依赖解析：manifest.dependencies 中每一项都须已安装。 */
  private resolveDependencies(manifest: PluginManifest): void {
    for (const dep of manifest.dependencies ?? []) {
      if (!this.plugins.has(dep)) {
        throw new Error(`plugin "${manifest.id}" depends on missing plugin "${dep}"`);
      }
    }
  }

  private require(id: string): PluginRecord {
    const rec = this.plugins.get(id);
    if (!rec) throw new Error(`plugin not found: ${id}`);
    return rec;
  }

  /** 构造注入给插件的上下文（缓存，生命周期钩子复用同一实例）。 */
  private buildContext(rec: PluginRecord): PluginContext {
    const cached = this.contexts.get(rec.manifest.id);
    if (cached) return cached;
    const manifest = rec.manifest;
    const logger: PluginLogger = {
      info: (m, f) => structLog('info', `[plugin:${manifest.id}] ${m}`, f),
      warn: (m, f) => structLog('warn', `[plugin:${manifest.id}] ${m}`, f),
      error: (m, f) => structLog('error', `[plugin:${manifest.id}] ${m}`, f),
    };
    // 增强（ctx.config 落地）：manifest.env 声明为缺省；声明键可被部署覆盖 ——
    // 同名裸 env 或 PLUGIN_<KEY> 前缀 env（仅限 manifest 显式声明的键，即插件作者
    // 划定的配置面）。白名单 env 视图（PLUGIN_*/AH_PLUGIN_*/envAllowlist）照旧并入
    // 原样键名。密钥类变量不进视图（白名单纪律不变）。此前 ctx.config 恒为空对象，
    // 声明但未实现。
    const envView = resolvePluginEnv(process.env, this.envAllowlist) as Record<string, unknown>;
    const declared = (manifest as { env?: Record<string, string> }).env ?? {};
    const config: Record<string, unknown> = { ...declared };
    for (const key of Object.keys(declared)) {
      const prefixed = process.env[`PLUGIN_${key}`];
      if (prefixed !== undefined) config[key] = prefixed;
      else if (process.env[key] !== undefined) config[key] = process.env[key];
    }
    Object.assign(config, envView);
    const ctx: PluginContext = {
      pluginId: manifest.id,
      manifest,
      config,
      logger,
      agentRegistry: this.registry,
      tools: new ToolRegistry(),
      router: getIntentRouter(),
      workflow: {
        createEngine: (executor: StepExecutor) => new DagEngine({ executor }),
        validate: (def: WorkflowDef) => {
          const probe = new DagEngine({ executor: async () => undefined });
          probe.validateWorkflow(def);
        },
      },
      a2a: {
        transport: (baseUrl: string) => new HttpA2ATransport(baseUrl),
        send: async (envelope: TaskEnvelope, baseUrl?: string): Promise<TaskResult> => {
          const url = baseUrl ?? process.env.AGENT_A2A_BASE_URL ?? '';
          if (!url) throw new Error('a2a.send 需要 baseUrl 或 AGENT_A2A_BASE_URL');
          return new HttpA2ATransport(url).send(envelope);
        },
      },
      cron: {
        // 中期：框架级 cron —— 进程共享调度器 + 插件名前缀防冲突 + 生命周期自动停。
        register: (opts: { name: string; everyMs: number; run: () => Promise<void> | void; leaderOnly?: boolean; jitterMs?: number }) => {
          const unreg = getProcessCronScheduler().register({
            ...opts,
            name: `${manifest.id}:${opts.name}`,
          });
          const arr = this.cronUnregs.get(manifest.id) ?? [];
          arr.push(unreg);
          this.cronUnregs.set(manifest.id, arr);
          return () => {
            const list = this.cronUnregs.get(manifest.id) ?? [];
            const i = list.indexOf(unreg);
            if (i >= 0) list.splice(i, 1);
            unreg();
          };
        },
      },
      events: {
        on: (l: PluginEventListener, opts?: PluginEventFilter) => {
          const entry = { listener: l, filter: opts };
          this.eventListeners.add(entry);
          return () => this.eventListeners.delete(entry);
        },
        emit: (e) => {
          for (const { listener, filter } of this.eventListeners) {
            if (filter && !matchesEventFilter(e, filter)) continue;
            try {
              void listener(e);
            } catch {
              /* 单个监听器异常不影响其它 */
            }
          }
          // 桥接到服务端宿主：ServerPluginHost.emit 内已硬编码把 memo:reminder
          // 事件经 reminder-bus 推前端 SSE（plugin-ext.ts）。否则插件 fire 的事件
          // 只在本 loader 内部总线流转，前端永远收不到提醒（曾导致「去喝水」提醒丢失）。
          try {
            this.serverHost?.emit(e);
          } catch {
            /* 宿主桥接异常不影响插件自身 */
          }
          emitAlert('warn', `plugin.${e.type}`, String(e.message ?? e.type), {
            plugin: manifest.id,
            ...e,
          });
        },
      },
      // 注入宿主时包一层：收集插件注册视图/路由的注销句柄，供 disable 对称撤回。
      server: this.serverHost
        ? {
            registerExtension: (ext: ServerExtension) => {
              const unreg = this.serverHost!.registerExtension(ext);
              const id = manifest.id;
              const arr = this.hostUnregs.get(id) ?? [];
              arr.push(unreg);
              this.hostUnregs.set(id, arr);
              return unreg;
            },
            // 透传插件事件给宿主（如 memo:reminder → reminder-bus → 前端 SSE）。
            emit: (e: PluginEvent) => {
              this.serverHost!.emit(e);
            },
          }
        : undefined,
      web: this.webHost
        ? {
            registerView: (view: PluginUIView) => {
              const unreg = this.webHost!.registerView(view);
              const id = manifest.id;
              const arr = this.hostUnregs.get(id) ?? [];
              arr.push(unreg);
              this.hostUnregs.set(id, arr);
              return unreg;
            },
          }
        : undefined,
      env: resolvePluginEnv(process.env, this.envAllowlist),
    };
    this.contexts.set(manifest.id, ctx);
    return ctx;
  }

  /** 把插件专属 ToolRegistry 合并进进程共享插件工具表（前缀 `${pluginId}__` 做命名空间隔离）。 */
  private mergePluginTools(rec: PluginRecord, ctx: PluginContext): void {
    const shared = getPluginToolRegistry();
    const prefix = `${rec.manifest.id}__`;
    // worker 沙箱形态的工具由沙箱内部执行配额（见 startWorkerSandbox 的 call 看门狗），
    // 此处仅对进程内形态（无 entry / isolation=none）包装配额守卫，避免双重计数。
    const inProcess = !shouldUseWorkerSandbox(rec.manifest);
    for (const { name, schema, fn } of ctx.tools.entries()) {
      const full = name.startsWith(prefix) ? name : prefix + name;
      const quotaFn = inProcess ? this.wrapWithQuota(rec.manifest.id, fn, rec.manifest.quota) : fn;
      shared.register(full, schema.description, schema.parameters as Record<string, unknown>, quotaFn, `plugin:${rec.manifest.id}`);
    }
  }

  /**
   * P2 插件资源配额守卫：包装插件工具函数。
   * - maxCallsPerRun：按插件 id 计数（enable 时重置），超限拒绝；
   * - callTimeoutMs：单次调用超时即拒绝（Promise.race 看门狗）。
   * 无配额声明时零开销直通（不包装）。
   */
  private wrapWithQuota(pluginId: string, fn: ToolFn, quota?: PluginManifest['quota']): ToolFn {
    const max = quota?.maxCallsPerRun;
    const timeoutMs = quota?.callTimeoutMs;
    if (!max && !timeoutMs) return fn;
    return async (args, ctx) => {
      if (max && max > 0) {
        const used = this.callCounts.get(pluginId) ?? 0;
        if (used >= max) {
          throw new Error(`插件 ${pluginId} 调用次数超限（>${max}）`);
        }
        this.callCounts.set(pluginId, used + 1);
      }
      if (!timeoutMs || timeoutMs <= 0) return fn(args, ctx);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`插件 ${pluginId} 调用超时（>${timeoutMs}ms）`));
        }, timeoutMs);
        Promise.resolve(fn(args, ctx)).then(
          (v) => { clearTimeout(timer); resolve(v); },
          (e) => { clearTimeout(timer); reject(e); },
        );
      });
    };
  }

  /** 从进程共享插件工具表移除该插件工具（按前缀）。 */
  private unmergePluginTools(rec: PluginRecord): void {
    const shared = getPluginToolRegistry();
    const prefix = `${rec.manifest.id}__`;
    for (const { name } of shared.entries()) {
      if (name.startsWith(prefix)) shared.unregister(name);
    }
  }

  /**
   * 对称撤回某插件经 ctx.server / ctx.web 注册的视图与路由。
   * 由 enable 时 buildContext 注入的包装层收集注销句柄；这里逐个执行并清空。
   * 注意：仅撤回该插件自身注册的内容，不影响其它插件或内置宿主项。
   */
  private unregisterHosts(id: string): void {
    const unregs = this.hostUnregs.get(id);
    if (!unregs) return;
    for (const unreg of unregs) {
      try {
        unreg();
      } catch {
        /* 单个宿主撤回异常不影响其它 */
      }
    }
    this.hostUnregs.delete(id);
  }

  /** 停止插件经 ctx.cron 注册的全部周期任务（disable / uninstall 时框架自动调用）。 */
  private stopCronJobs(id: string): void {
    const unregs = this.cronUnregs.get(id);
    if (!unregs) return;
    for (const unreg of unregs) {
      try {
        unreg();
      } catch {
        /* 单个任务停止异常不影响其它 */
      }
    }
    this.cronUnregs.delete(id);
  }

  /** 把 PluginManifest 的能力声明转成可路由的 AgentCard（复用既有 agent 代码路径）。 */
  private toAgentCard(m: PluginManifest): AgentCard {
    return {
      id: m.id,
      name: m.name ?? m.id,
      // 插件可声明行业域（用于合规画像叠加 + 跨行业不可信隔离升级），缺省 generic。
      domain: (m.domain as AgentCard['domain']) ?? 'generic',
      description: m.description,
      capabilities: m.capabilities,
      transport: m.transport ?? 'local',
      endpoint: m.endpoint,
      version: m.version,
      // 插件可声明最低隔离级别（P2.d），经 resolveIsolationBackend 收敛。
      isolation: m.isolation,
      // 插件可声明装配配方（系统提示词 / 技能 / MCP / 工具面收窄），复用 AgentAssembly。
      assembly: m.assembly,
      // 启用即视为健康；真实探活/心跳留 P2。
      health: { status: 'healthy', lastHeartbeat: Date.now(), load: 0 },
    };
  }
}

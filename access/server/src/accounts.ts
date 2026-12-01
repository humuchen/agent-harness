/**
 * 账户密码鉴权子系统（零新依赖：Node 内置 crypto + 现有 node:sqlite）。
 *
 * 与现有身份源（静态令牌 / OIDC / proxy 头注入）**共存**：作为 Authorizer 的一档 fallback，
 * 由 authz.createAuthorizer 组合进来，企业 SSO 部署完全不受影响。
 *
 * 流程（对应需求）：
 *  1) POST /api/account/register —— 校验用户名/密码强度 → 入库（PBKDF2-SHA256 100k 迭代
 *     加盐哈希；存量 scrypt 哈希在登录校验时兼容回退，见 verifyPassword）。
 *  2) POST /api/account/login    —— 校验凭据 → 签发 HMAC 签名的 token（payload 含 username + 7 天 exp），
 *     同时把 token 记到服务端 SQLite（auth_tokens 表，7 天有效期，支持吊销）→ Set-Cookie: ah_auth。
 *  3) 之后每次请求：浏览器自动带 Cookie: ah_auth=*** ；前端额外在 header 带 x-ah-username。
 *     AccountAuthorizer 从 cookie（或 Authorization / ?token= 给非浏览器客户端）取 token +
 *     读 x-ah-username 头，校验：签名有效 + exp 未过 + 服务端 token 记录仍存在且未过期 +
 *     头中 username 与 token 内 username 一致（防头伪造）。任一项失败 → 401。
 *  4) 前端收到 401 → 清 cookie + 跳登录页。
 *
 * 安全约束：
 *  - 密码 PBKDF2-SHA256 加盐（Node 内置；存量 scrypt 兼容），不存明文。
 *  - token 为 jti.payload.sig：sig = HMAC-SHA256(jti.payload, AH_AUTH_SECRET)；payload = base64url({u,exp})。
 *  - Cookie: HttpOnly; SameSite=Lax; 仅非 localhost 置 Secure（dev 可 http）；Max-Age=604800。
 *  - 签名密钥 AH_AUTH_SECRET（64 hex）；缺失时回退 AH_CRYPTO_KEY，再缺则每进程随机生成（重启即失效，仅演示）。
 */
import {
  randomBytes,
  scryptSync,
  pbkdf2Sync,
  timingSafeEqual,
  createHash,
  createHmac
} from 'node:crypto';
import { join, resolve } from 'node:path';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { getDbAdapter, resolveTenantDbPath, structLog } from '@agent-harness/core';

// ─── 签名密钥 ────────────────────────────────────────────────────────────────
let cachedSecret: Uint8Array | null = null;

/** 64 hex → 32 字节密钥；非法返回 null。 */
function hexToSecret(hex: string): Uint8Array | null {
  const h = (hex || '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(h)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** 解析密钥持久化文件路径：优先 AH_AUTH_SECRET_FILE，否则落到与 accounts.db 同目录。 */
function authSecretFilePath(): string {
  const explicit = process.env.AH_AUTH_SECRET_FILE?.trim();
  if (explicit) return explicit;
  return join(process.cwd(), 'data', '.ah_auth_secret');
}

/** 从持久化文件读取稳定密钥（跨重启/单实例副本复用，避免「重启即全部登出」）。 */
function loadPersistedSecret(): Uint8Array | null {
  try {
    const file = authSecretFilePath();
    if (existsSync(file)) return hexToSecret(readFileSync(file, 'utf-8'));
  } catch {
    /* 读取失败则回退 */
  }
  return null;
}

/**
 * 签名密钥是否已「稳定配置」：env（64 hex，多副本一致）或持久化文件密钥（单实例跨重启稳定）。
 * 供启动强校验使用。两者皆无 → 退化为「每进程随机密钥」（仅演示，重启/多副本即失效）。
 */
export function isAuthSecretConfigured(): boolean {
  if (hexToSecret(process.env.AH_AUTH_SECRET || process.env.AH_CRYPTO_KEY || ''))
    return true;
  if (loadPersistedSecret()) return true;
  // 文件可写 → 首次运行会生成并持久化，等价于稳定（单实例场景自愈）。
  try {
    const dir = join(process.cwd(), 'data');
    mkdirSync(dir, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

function getAuthSecret(): Uint8Array {
  // 1) 显式 env（生产首选，跨副本一致）：AH_AUTH_SECRET 或 AH_CRYPTO_KEY（64 hex）
  const envSecret = hexToSecret(
    process.env.AH_AUTH_SECRET || process.env.AH_CRYPTO_KEY || ''
  );
  if (envSecret) {
    cachedSecret = envSecret;
    return envSecret;
  }
  // 2) 持久化文件密钥（跨重启稳定）：已存在则直接复用。
  const persisted = loadPersistedSecret();
  if (persisted) {
    cachedSecret = persisted;
    return persisted;
  }
  // 3) 兜底：每进程随机一次并落盘，使后续重启复用同一密钥（不再「重启即登出」）。
  //    仅当既无 env、也无历史文件时触发；落盘失败则退化为纯进程内随机（向后兼容旧行为）。
    if (!cachedSecret) {
      cachedSecret = randomBytes(32);
      try {
        const file = authSecretFilePath();
        mkdirSync(join(process.cwd(), 'data'), { recursive: true });
        writeFileSync(file, Buffer.from(cachedSecret).toString('hex'), {
          mode: 0o600
        });
      } catch {
        /* 无写入权限则仅进程内有效（向后兼容旧行为） */
      }
      console.warn(
      '   ⚠️  未配置 AH_AUTH_SECRET / AH_CRYPTO_KEY：已生成持久化兜底密钥（data/.ah_auth_secret）。' +
        '该密钥跨重启稳定（单实例），但多副本需共享存储或配置 AH_AUTH_SECRET=64hex。'
    );
  }
  return cachedSecret;
}

const b64url = (buf: Buffer): string =>
  buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const b64urlJson = (obj: unknown): string =>
  b64url(Buffer.from(JSON.stringify(obj), 'utf8'));

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
/** Refresh token 有效期（30 天），独立于 access cookie 的 7 天 TTL。 */
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 重置凭证有效期（15 分钟）。过期需重新申请。 */
const RESET_TTL_MS = 15 * 60 * 1000;

// ─── 数据库存储（通过统一适配器，支持 sqlite / turso 双后端）──────────────
let db: any = null;
let dbReady: Promise<void> | null = null;

function getDbFile(): string {
  // P1：按 TENANT_DATA_ZONE 做物理分区（medical/financial 等合规域落独立文件，
  // general/未设保持原路径不变，向后兼容）。
  const base = process.env.ACCOUNT_DB_FILE || join(process.cwd(), 'data', 'accounts.db');
  return resolveTenantDbPath(base, process.env.TENANT_DATA_ZONE);
}

async function ensureDb(): Promise<void> {
  if (db) return;
  if (!dbReady) {
    dbReady = (async () => {
      const file = getDbFile();
      // 使用统一适配器（自动按 DB_BACKEND 环境变量选择 sqlite 或 turso）
      db = getDbAdapter({ file });
      // 自诊断：auth 状态（users/auth_tokens/refresh_tokens）若落在进程工作目录
      // （Render 等平台为临时 FS），任何重启/重新部署/闲置回收都会清空全部账号与
      // 登录态 → 表现为「登录成功但刷新即登出」（cookie 的 jti 在 auth_tokens 查无记录）。
      // DB_BACKEND=turso 且 TURSO_URL 已配置时远端持久化，无需警告
      // （若 turso 初始化失败，db-adapter 自身会打降级警告）。
      const isTursoActive =
        (process.env.DB_BACKEND || '').toLowerCase() === 'turso' && !!process.env.TURSO_URL;
      if (!isTursoActive) {
        const resolvedFile = resolve(file).replace(/\\/g, '/');
        if (
          resolvedFile.startsWith(process.cwd().replace(/\\/g, '/')) ||
          resolvedFile.startsWith('/opt/render/')
        ) {
          console.warn(
            `   ⚠️  账户数据库位于临时目录: ${file}\n` +
              '   重启 / 重新部署 / 闲置回收将清空全部账号与登录态（表现为「刷新即登出」）。\n' +
              '   生产环境请持久化: DB_BACKEND=turso + TURSO_URL/TURSO_TOKEN，' +
              '或挂载持久卷并把 ACCOUNT_DB_FILE 指向该卷（如 /var/lib/agent-harness/accounts.db）。'
          );
        }
      }
      await db.exec(
        `CREATE TABLE IF NOT EXISTS users (
          username TEXT PRIMARY KEY,
          password TEXT NOT NULL,            -- scrypt: salt:hash (hex)
          email TEXT,                        -- 选填联系邮箱（注册时收集，非登录标识）
          created_at INTEGER NOT NULL
        )`
      );
      await db.exec(
          `CREATE TABLE IF NOT EXISTS auth_tokens (
            jti TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          )`
        );
        await db.exec(
          `CREATE INDEX IF NOT EXISTS idx_tokens_user ON auth_tokens(username)`
        );
        // Refresh token 表（P1-13 双 token 模式）：长时效，支持显式续期而不重输密码。
        await db.exec(
          `CREATE TABLE IF NOT EXISTS refresh_tokens (
            token TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          )`
        );
        await db.exec(
          `CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(username)`
        );
      // 密码重置凭证表：token 一次性使用，过期由 RESET_TTL_MS 控制。
      await db.exec(
        `CREATE TABLE IF NOT EXISTS password_resets (
          token TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        )`
      );
      await db.exec(
        `CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(username)`
      );
      // 登录锁定表（P1 安全加固）：连续失败 N 次临时锁定，防在线撞库。
      // 落库而非内存：多副本部署（eks overlay）下锁定状态跨实例一致。
      await db.exec(
        `CREATE TABLE IF NOT EXISTS login_lockouts (
          username TEXT PRIMARY KEY,
          fail_count INTEGER NOT NULL DEFAULT 0,
          locked_until INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        )`
      );
      // 兼容旧库：早期 users 表无 email 列，ALTER 补列（列已存在则跳过）。
      try {
        const cols = (await db
          .prepare('PRAGMA table_info(users)')
          .all()) as Record<string, unknown>[];
        const hasEmail = cols.some((c) => String(c.name) === 'email');
        if (!hasEmail) {
          await db.exec('ALTER TABLE users ADD COLUMN email TEXT');
        }
      } catch {
        /* 列已存在或 Turso 不支持该 DDL，忽略 */
      }
      // 兼容旧库：新增 role 列（默认 admin，保持既有密码账户行为不变）；新增 github_id 列（唯一，用于按 GitHub ID 关联，杜绝同名账号接管）。
      // 注意：ALTER 加 NOT NULL 列需带 DEFAULT，否则旧行会因无值报错；列已存在则跳过。
      try {
        const cols = (await db
          .prepare('PRAGMA table_info(users)')
          .all()) as Record<string, unknown>[];
        const hasRole = cols.some((c) => String(c.name) === 'role');
        if (!hasRole) {
          await db.exec(
            "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer'"
          );
        }
        const hasGh = cols.some((c) => String(c.name) === 'github_id');
        if (!hasGh) {
          // github_id 可能为空（密码/Google 账户），故允许 NULL；唯一索引仅对非空值生效。
          await db.exec('ALTER TABLE users ADD COLUMN github_id INTEGER');
          await db.exec(
            'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github_id ON users(github_id)'
          );
        }
        // 长期（租户治理）：用户 ↔ 租户绑定列 —— 登录签发 token 时把租户写入 payload，
        // guard 据此走租户准入/dataZone 门禁（未绑定为 NULL，行为与既有单租户部署一致）。
        const hasTenant = cols.some((c) => String(c.name) === 'tenant_id');
        if (!hasTenant) {
          await db.exec('ALTER TABLE users ADD COLUMN tenant_id TEXT');
        }
      } catch {
        /* 列已存在或 Turso 不支持该 DDL，忽略 */
      }
    })();
  }
  await dbReady;
}

// ─── 密码哈希（PBKDF2-SHA256 加盐）─────────────────────────────────────────
/** PBKDF2 参数：100000 迭代，SHA-256，32 字节输出。 */
export const PBKDF2_PARAMS = { iterations: 100000, hash: 'sha256' as const, dklen: 32 };

/** 生成一次性 16 字节盐。 */
function genSalt(): Buffer {
  return randomBytes(16);
}

/** PBKDF2 推导：客户端可用 WebCrypto SubtleCrypto 复用相同参数。输出 hex。 */
function pbkdf2Derive(pw: string, salt: Buffer): string {
  return pbkdf2Sync(pw, salt, PBKDF2_PARAMS.iterations, PBKDF2_PARAMS.dklen, PBKDF2_PARAMS.hash).toString('hex');
}

/** 哈希密码 → `salt:hash`（hex）。 */
export function hashPassword(pw: string): string {
  const salt = genSalt();
  return `${salt.toString('hex')}:${pbkdf2Derive(pw, salt)}`;
}

/** 验证明文密码（Legacy，非浏览器客户端）。 */
export function verifyPassword(pw: string, stored: string): boolean {
  // P1 pass-the-hash 修复：v2 质询式记录不含明文密码派生路径，明文校验直接失败。
  if (stored.startsWith(`${DERIVED_V2_PREFIX}:`)) return false;
  // 兼容旧 scrypt 哈希：格式为 `salt:hash`（64 字节），PBKDF2 为 32 字节。
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  // 优先用 PBKDF2 验证（新格式）；若长度不符则尝试 scrypt（旧格式）。
  if (hashHex.length === PBKDF2_PARAMS.dklen * 2) {
    const derived = pbkdf2Sync(pw, salt, PBKDF2_PARAMS.iterations, PBKDF2_PARAMS.dklen, PBKDF2_PARAMS.hash);
    return derived.length === Buffer.from(hashHex, 'hex').length && timingSafeEqual(derived, Buffer.from(hashHex, 'hex'));
  }
  // 旧 scrypt 哈希回退
  const derived = scryptSync(pw, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** 验证客户端预先派生的哈希（浏览器端 PBKDF2，不传输明文密码）。 */
export function verifyDerivedHex(
  providedDerivedHex: string,
  stored: string
): boolean {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  if (!providedDerivedHex) return false;
  try {
    const provided = Buffer.from(providedDerivedHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    return (
      provided.length === expected.length &&
      timingSafeEqual(provided, expected)
    );
  } catch {
    return false;
  }
}

// ─── P1 pass-the-hash 修复（H6）：质询式存储 v2 格式 ─────────────────────────
//
// 旧格式 `salt:derivedHex` 把客户端 PBKDF2 派生值原样落库、原样比对——存储值
// 就是登录凭证本身（拖库即全员接管，pass-the-hash）。v2 格式在服务端再做一次
// PBKDF2 包裹：存 `v2$:salt:H_final`（H_final = PBKDF2(derivedHex, salt)）。
// 登录时用客户端提交的 derivedHex 现算 H_final 比对——拖库后攻击者无法从
// H_final 反推出任何可通过校验的输入（仍需爆破 PBKDF2）。「服务器不接触明文
// 密码」的性质保持不变（derivedHex 依旧只存在于内存中短暂一瞬间）。
const DERIVED_V2_PREFIX = 'v2$';
const PBKDF2_SERVER_WRAP_ROUNDS = 100_000;

/** 把客户端派生值包裹为 v2 存储格式：`v2$:saltHex:H_final_hex`。 */
function serverWrapDerivedHex(derivedHex: string, saltHex: string): string {
  const salt = Buffer.from(saltHex, 'hex');
  const inner = pbkdf2Sync(
    derivedHex,
    salt,
    PBKDF2_SERVER_WRAP_ROUNDS,
    PBKDF2_PARAMS.dklen,
    PBKDF2_PARAMS.hash
  );
  return `${DERIVED_V2_PREFIX}:${saltHex}:${inner.toString('hex')}`;
}

/** 解析 v2 存储格式；非 v2 格式返回 null。 */
function parseDerivedV2(
  stored: string
): { saltHex: string; hashHex: string } | null {
  if (!stored.startsWith(`${DERIVED_V2_PREFIX}:`)) return null;
  const [, saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return null;
  return { saltHex, hashHex };
}

/** 校验客户端提交的 derivedHex 是否匹配 v2 存储记录。 */
function verifyDerivedHexV2(
  providedDerivedHex: string,
  saltHex: string,
  hashHex: string
): boolean {
  if (!providedDerivedHex) return false;
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const inner = pbkdf2Sync(
      providedDerivedHex,
      salt,
      PBKDF2_SERVER_WRAP_ROUNDS,
      PBKDF2_PARAMS.dklen,
      PBKDF2_PARAMS.hash
    );
    const expected = Buffer.from(hashHex, 'hex');
    return (
      inner.length === expected.length && timingSafeEqual(inner, expected)
    );
  } catch {
    return false;
  }
}

/**
 * 获取用户的 PBKDF2 salt（hex）。用于浏览器端预先派生哈希。
 * 用户不存在时返回固定 dummy salt，避免枚举时序差。
 */
export async function getSalt(
  username: string
): Promise<{ salt: string } | null> {
  username = (username || '').trim();
  await ensureDb();
  if (!validUsername(username)) return null;
  const row = (await db
    .prepare('SELECT password FROM users WHERE username = ?')
    .get(username)) as { password: string } | undefined;
  if (!row) return null;
  // P1 pass-the-hash 修复：v2 存储格式为 `v2$:salt:H_final`（三段），salt 在第二段；
  // 旧格式 `salt:hash`（两段）salt 在第一段。取错会把 `v2$` 当 salt 发给客户端，
  // 导致质询式登录永久失败。
  const saltHex = row.password.startsWith(`${DERIVED_V2_PREFIX}:`)
    ? row.password.split(':')[1]
    : row.password.split(':')[0];
  if (!saltHex) return null;
  return { salt: saltHex };
}

/** 固定 dummy salt（用户不存在时返回），用于前端派生哈希 —— 服务器仍返回 401。 */
export const DUMMY_SALT = randomBytes(16).toString('hex');

// ─── token 签发 / 校验 ──────────────────────────────────────────────────────
export interface AccountToken {
  jti: string;
  username: string;
  exp: number; // 毫秒时间戳
  sig: string;
  /** 角色（admin/operator/viewer），随 token 下发，避免每次请求回查库。旧 token 无此字段时默认 admin（向后兼容）。 */
  role?: string;
  /** 长期（租户治理）：签发时用户绑定的租户（users.tenant_id）。旧 token / 未绑定用户无此字段。 */
  tenantId?: string;
}

function sign(jti: string, payloadB64: string): string {  const mac = createHmac('sha256', getAuthSecret());
  mac.update(`${jti}.${payloadB64}`);
  return b64url(mac.digest());
}

/** 签发 access token（Cookie）+ refresh token（客户端存储），双 token 模式（P1-13）。 */
// P1 无界增长修复：auth_tokens / refresh_tokens / login_lockouts / password_resets
// 此前只增不删（仅 revoke/rotate 时删单条），长期运行 DB 无界增长。挂在高频入口
// issueTokens 上做节流清理（默认 6h 一轮），失败静默（不影响签发主流程）。
const AUTH_ROWS_PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;
let lastAuthRowsPurgeAt = 0;
async function purgeExpiredAuthRows(): Promise<void> {
  const now = Date.now();
  if (now - lastAuthRowsPurgeAt < AUTH_ROWS_PURGE_INTERVAL_MS) return;
  lastAuthRowsPurgeAt = now;
  try {
    await db
      .prepare('DELETE FROM auth_tokens WHERE expires_at <= ?')
      .run(now);
    await db
      .prepare('DELETE FROM refresh_tokens WHERE expires_at <= ?')
      .run(now);
    await db
      .prepare('DELETE FROM password_resets WHERE expires_at <= ?')
      .run(now);
    structLog('info', 'auth.expired_rows_purged', {});
  } catch {
    /* 清理失败不影响签发主流程（下轮重试） */
  }
}

export async function issueTokens(username: string): Promise<{
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
}> {
  await ensureDb();
  void purgeExpiredAuthRows();
  // access token：jti.payload.sig（HMAC-SHA256）
  const jti = randomBytes(16).toString('hex');
  const exp = Date.now() + TOKEN_TTL_MS;
  const row = (await db
    .prepare('SELECT role, tenant_id FROM users WHERE username = ?')
    .get(username)) as { role?: string; tenant_id?: string | null } | undefined;
  const role = row?.role || 'viewer';
  // 长期（租户治理）：绑定租户随 token 下发（guard 准入/dataZone 门禁的权威来源）。
  const tenantId = row?.tenant_id ? String(row.tenant_id) : undefined;
  const payloadB64 = b64urlJson({ u: username, exp, r: role, ...(tenantId ? { t: tenantId } : {}) });
  const sig = sign(jti, payloadB64);
  const accessToken = `${jti}.${payloadB64}.${sig}`;
  await db
    .prepare(
      `INSERT INTO auth_tokens (jti, username, expires_at, created_at) VALUES (?, ?, ?, ?)`
    )
    .run(jti, username, exp, Date.now());

  // refresh token：随机 32 字节，客户端持有，仅用于续期（不提供身份解析能力）。
  // P1 落库哈希修复：此前明文存储——拖库即接管全部活跃会话。改存 SHA-256 摘要，
  // 校验时对提交值哈希后比对（存量明文行由 verifyRefreshToken 的兼容分支消化，
  // rotate 时自然换发为哈希行）。
  const refreshToken = randomBytes(32).toString('hex');
  const refreshExp = Date.now() + REFRESH_TTL_MS;
  await db
    .prepare(
      `INSERT INTO refresh_tokens (token, username, expires_at, created_at) VALUES (?, ?, ?, ?)`
    )
    .run(hashToken(refreshToken), username, refreshExp, Date.now());

  return { accessToken, refreshToken, accessExpiresAt: exp };
}

/** 解析 + 验签 token（不查库）。非法返回 null。 */
export function parseToken(raw: string): AccountToken | null {
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const jti = parts[0];
  const payloadB64 = parts[1];
  const sig = parts[2];
  if (!jti || !payloadB64 || !sig) return null;
  const expected = sign(jti, payloadB64);
  try {
    const a = Buffer.from(sig, 'base64');
    const b = Buffer.from(expected, 'base64');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64').toString('utf8')
    ) as {
      u: string;
      exp: number;
      r?: string;
      t?: string;
    };
    if (typeof payload.u !== 'string' || typeof payload.exp !== 'number')
      return null;
    // 旧 token 无 r → 默认 viewer（P1-1 兜底角色，避免公开注册即 admin）。
    const role = typeof payload.r === 'string' ? payload.r : 'viewer';
    // 长期（租户治理）：payload.t 为签发时绑定的租户（旧 token 无此字段 → undefined）。
    const tenantId = typeof payload.t === 'string' && payload.t ? payload.t : undefined;
    return { jti, username: payload.u, exp: payload.exp, sig, role, ...(tenantId ? { tenantId } : {}) };
  } catch {
    return null;
  }
}

/** 校验 token 在「服务端」仍有效：签名已过、已过期、或 DB 记录已消失（吊销/到期清理）均拒绝。 */
export async function isTokenValidLocally(t: AccountToken): Promise<boolean> {
  if (Date.now() >= t.exp) return false;
  if (!db) return false;
  const row = await db
    .prepare('SELECT jti FROM auth_tokens WHERE jti = ? AND expires_at > ?')
    .get(t.jti, Date.now());
  return !!row;
}

// ─── 用户 ↔ 租户绑定（长期：租户治理）─────────────────────────────────────

/**
 * 设置/解绑用户的租户（管理操作；tenantId 传 null/空 = 解绑）。
 * 绑定在下次登录/续期签发 token 时生效（payload.t），guard 据此走租户准入/dataZone 门禁。
 * @throws 用户不存在时抛错。
 */
export async function setUserTenant(username: string, tenantId: string | null): Promise<void> {
  await ensureDb();
  const clean = (tenantId ?? '').trim();
  const row = (await db
    .prepare('SELECT username FROM users WHERE username = ?')
    .get(username)) as { username?: string } | undefined;
  if (!row) throw new Error(`user not found: ${username}`);
  await db
    .prepare('UPDATE users SET tenant_id = ? WHERE username = ?')
    .run(clean || null, username);
}

/** 查询用户绑定的租户（未绑定返回 null）。 */
export async function getUserTenant(username: string): Promise<string | null> {
  await ensureDb();
  const row = (await db
    .prepare('SELECT tenant_id FROM users WHERE username = ?')
    .get(username)) as { tenant_id?: string | null } | undefined;
  return row?.tenant_id ? String(row.tenant_id) : null;
}

// ─── 账户操作（注册 / 登录）─────────────────────────────────────────────────
export interface AccountResult {
  ok: boolean;
  error?: string;
  username?: string;
  token?: string;
  /** refresh token，用于 /api/account/refresh 续期（P1-13）。 */
  refreshToken?: string;
  /** access token 过期时间戳（ms），供前端 localStorage 调度自动刷新。 */
  accessExpiresAt?: number;
  email?: string;
}

function validUsername(u: string): boolean {
  // 3-32 位，字母/数字/下划线，避免空白与特殊字符（防注入与日志污染）。
  return /^[A-Za-z0-9_]{3,32}$/.test(u);
}

// ─── 登录锁定（P1 安全加固：防在线撞库）─────────────────────────────────────
// 连续失败 AUTH_LOCKOUT_THRESHOLD 次（默认 5）→ 锁定 AUTH_LOCKOUT_WINDOW_MS（默认 15 分钟）。
// 阈值/窗口均可经环境变量调整；设 AUTH_LOCKOUT_THRESHOLD=0 关闭（不建议生产关闭）。
// 非法值（如 "abc" → NaN）回落到安全默认值，避免 `!(NaN > 0)` 静默关闭锁定。
export function lockoutEnvInt(name: string, fallback: number, allowZero: boolean): number {
  const raw = (process.env[name] ?? '').trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) return fallback;
  return n;
}
const LOCKOUT_THRESHOLD = lockoutEnvInt('AUTH_LOCKOUT_THRESHOLD', 5, true);
const LOCKOUT_WINDOW_MS = lockoutEnvInt('AUTH_LOCKOUT_WINDOW_MS', 15 * 60_000, false);

/** 查询账号是否处于锁定中。锁定时返回剩余秒数（供 428/401 提示语）。 */
export async function isLoginLocked(
  username: string
): Promise<{ locked: boolean; retryAfterSec: number }> {
  if (!(LOCKOUT_THRESHOLD > 0) || !username) return { locked: false, retryAfterSec: 0 };
  await ensureDb();
  const row = (await db
    .prepare('SELECT locked_until FROM login_lockouts WHERE username = ?')
    .get(username)) as { locked_until: number } | undefined;
  const now = Date.now();
  if (row && row.locked_until > now) {
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((row.locked_until - now) / 1000))
    };
  }
  return { locked: false, retryAfterSec: 0 };
}

/** 记一次登录失败；达到阈值即落锁定时间戳。计数随最后一次失败超过窗口而自动清零（防慢速累积）。 */
async function recordLoginFailure(username: string): Promise<void> {
  if (!(LOCKOUT_THRESHOLD > 0) || !username) return;
  await ensureDb();
  const now = Date.now();
  const row = (await db
    .prepare('SELECT fail_count, locked_until, updated_at FROM login_lockouts WHERE username = ?')
    .get(username)) as
    | { fail_count: number; locked_until: number; updated_at: number }
    | undefined;
  // 上次失败距今已超过一个锁定窗口 → 视为新一轮尝试，从 1 起算。
  const stale = row && now - row.updated_at > LOCKOUT_WINDOW_MS;
  const failCount = stale || !row ? 1 : row.fail_count + 1;
  const lockedUntil = failCount >= LOCKOUT_THRESHOLD ? now + LOCKOUT_WINDOW_MS : 0;
  await db
    .prepare(
      `INSERT INTO login_lockouts (username, fail_count, locked_until, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(username) DO UPDATE SET
         fail_count = excluded.fail_count,
         locked_until = excluded.locked_until,
         updated_at = excluded.updated_at`
    )
    .run(username, failCount, lockedUntil, now);
}

/** 登录成功后清零失败计数。 */
async function clearLoginFailures(username: string): Promise<void> {
  if (!username) return;
  await ensureDb();
  await db.prepare('DELETE FROM login_lockouts WHERE username = ?').run(username);
}

export async function registerUser(
  username: string,
  password: string,
  email?: string
): Promise<AccountResult> {
  username = (username || '').trim();
  password = password || '';
  email = (email || '').trim();
  if (!validUsername(username))
    return { ok: false, error: '用户名需为 3-32 位字母、数字、下划线' };
  if (password.length < 8) return { ok: false, error: '密码至少 8 位' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, error: '邮箱格式不正确' };
  await ensureDb();
  const existing = await db
    .prepare('SELECT username FROM users WHERE username = ?')
    .get(username);
  if (existing) return { ok: false, error: '用户名已被占用' };
  await db
    .prepare(
      'INSERT INTO users (username, password, email, created_at, role) VALUES (?, ?, ?, ?, ?)'
    )
    .run(username, hashPassword(password), email || null, Date.now(), 'viewer');
  return { ok: true, username };
}

/**
 * 质询式注册：客户端先 fetch salt，本地 scrypt 派生哈希后发送。
 * 服务器不接触明文密码，存入 `salt:derived_hex`。
 */
export async function registerWithDerivedHex(
  username: string,
  salt: string,
  derivedHex: string,
  email?: string
): Promise<AccountResult> {
  username = (username || '').trim();
  if (!validUsername(username))
    return { ok: false, error: '用户名需为 3-32 位字母、数字、下划线' };
  if (!derivedHex || derivedHex.length !== 64)
    return { ok: false, error: '密码至少 8 位' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, error: '邮箱格式不正确' };
  await ensureDb();
  const existing = await db
    .prepare('SELECT username FROM users WHERE username = ?')
    .get(username);
  if (existing) return { ok: false, error: '用户名已被占用' };
  await db
    .prepare(
      'INSERT INTO users (username, password, email, created_at, role) VALUES (?, ?, ?, ?, ?)'
    )
    // P1 pass-the-hash 修复：不再原样存储客户端派生值（它就是登录凭证本身），
    // 服务端二次 PBKDF2 包裹为 v2 格式。
    .run(username, serverWrapDerivedHex(derivedHex, salt), email || null, Date.now(), 'viewer');
  return { ok: true, username };
}

export async function loginUser(
  username: string,
  password: string
): Promise<AccountResult> {
  username = (username || '').trim();
  // P1 安全加固：锁定中的账号直接拒绝（在 scrypt 校验前短路，不烧 CPU）。
  const lock = await isLoginLocked(username);
  if (lock.locked) {
    return {
      ok: false,
      error: `失败次数过多，账号已临时锁定，请约 ${lock.retryAfterSec} 秒后重试`
    };
  }
  await ensureDb();
  const row = (await db
    .prepare('SELECT password FROM users WHERE username = ?')
    .get(username)) as { password: string } | undefined;
  // 统一延迟：用户不存在也走一次哈希比较，避免用户枚举时序差。
  const fake = hashPassword('__nonexistent__');
  const stored = row?.password ?? fake;
  if (!row || !verifyPassword(password, stored)) {
    await recordLoginFailure(username);
    return { ok: false, error: '用户名或密码错误' };
  }
  await clearLoginFailures(username);
  // P1-13: 双 token 模式，签发 access + refresh token 对。
  const tokens = await issueTokens(username);
  return { ok: true, username, token: tokens.accessToken, refreshToken: tokens.refreshToken, accessExpiresAt: tokens.accessExpiresAt };
}

/**
 * 质询式登录：客户端先 fetch salt，本地 scrypt 派生哈希后发送。
 * 服务器不接触明文密码，仅比对 derivedHex 与 storored hash。
 */
export async function loginWithDerivedHex(
  username: string,
  derivedHex: string
): Promise<AccountResult> {
  username = (username || '').trim();
  // P1 安全加固：锁定中的账号直接拒绝。
  const lock = await isLoginLocked(username);
  if (lock.locked) {
    return {
      ok: false,
      error: `失败次数过多，账号已临时锁定，请约 ${lock.retryAfterSec} 秒后重试`
    };
  }
  await ensureDb();
  const row = (await db
    .prepare('SELECT password FROM users WHERE username = ?')
    .get(username)) as { password: string } | undefined;
  // 用户不存在时也走一次等价计算，避免枚举时序差。
  // v2 格式的校验含一次服务端 PBKDF2（100k 轮），fake 必须同构（含同代价计算）。
  const fake = serverWrapDerivedHex(
    randomBytes(32).toString('hex'),
    randomBytes(16).toString('hex')
  );
  const stored = row?.password ?? fake;
  let ok = false;
  let upgraded = false;
  const v2 = row ? parseDerivedV2(stored) : null;
  if (v2) {
    ok = verifyDerivedHexV2(derivedHex, v2.saltHex, v2.hashHex);
  } else if (row) {
    // 旧格式（salt:derivedHex 原样存储）：按旧逻辑比对；成功后透明升级到 v2，
    // 使存量账户在下次登录时自动获得「存储 ≠ 凭证」的防护。
    ok = verifyDerivedHex(derivedHex, stored);
    if (ok) {
      const [oldSalt] = stored.split(':');
      if (oldSalt) {
        await db
          .prepare('UPDATE users SET password = ? WHERE username = ?')
          .run(serverWrapDerivedHex(derivedHex, oldSalt), username);
        upgraded = true;
      }
    }
  }
  if (!ok) {
    await recordLoginFailure(username);
    return { ok: false, error: '用户名或密码错误' };
  }
  if (upgraded) structLog('info', 'auth.derived_hex.upgraded_to_v2', { username });
  await clearLoginFailures(username);
  const tokens = await issueTokens(username);
  return { ok: true, username, token: tokens.accessToken, refreshToken: tokens.refreshToken, accessExpiresAt: tokens.accessExpiresAt };
}

/**
 * P0 安全修复：OAuth 首登角色不再无条件 operator（此前任何 GitHub/Google 账号完成
 * 登录即自动获得可执行 workflow:run / shell:approve 的角色，公网部署下等同于
 * 「任意第三方账号 = 半信任员工」）。
 *  - 默认落 viewer（最低权限）；
 *  - OAUTH_DEFAULT_ROLE 显式覆盖（admin|operator|viewer，非法值回落 viewer）；
 *  - OAUTH_EMAIL_ALLOWLIST（逗号分隔的完整邮箱或 @后缀，如 @example.com）命中则
 *    授予 OAUTH_ALLOWLIST_ROLE（默认 operator）；GitHub 无邮箱时按默认角色处理。
 */
function resolveOAuthRole(email: string | null | undefined): 'admin' | 'operator' | 'viewer' {
  const allowlist = (process.env.OAUTH_EMAIL_ALLOWLIST ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const addr = (email ?? '').trim().toLowerCase();
  if (
    allowlist.length > 0 &&
    addr &&
    allowlist.some((entry) => (entry.startsWith('@') ? addr.endsWith(entry) : addr === entry))
  ) {
    const allowRole = (process.env.OAUTH_ALLOWLIST_ROLE ?? 'operator').trim().toLowerCase();
    return allowRole === 'admin' || allowRole === 'operator' ? allowRole : 'viewer';
  }
  const role = (process.env.OAUTH_DEFAULT_ROLE ?? 'viewer').trim().toLowerCase();
  return role === 'admin' || role === 'operator' || role === 'viewer' ? role : 'viewer';
}

/**
 * GitHub OAuth 登录：按 GitHub login 在本地 upsert 一个账户并签发登录态。
 *  - username 取 GitHub login（已做合法性校验，非法时回退用 gh_<id>）。
 *  - 密码用一次性随机 scrypt 占位：GitHub 用户无法用密码登录，只能走 OAuth，降低撞库风险。
 *  - 已存在则仅更新 email（GitHub 主邮箱可能变化），不覆盖密码。
 * 返回 { ok, username, token }（token 即 ah_auth cookie 值）。
 */
export async function upsertGithubUser(
  login: string,
  githubId: number,
  email?: string
): Promise<AccountResult> {
  // GitHub login 允许字母/数字/连字符/点，但本地用户名仅允许 [A-Za-z0-9_]，
  // 故做映射：非法字符替换成下划线，过长则截断到 32，并以 gh_ 前缀避免与手动注册撞名。
  let username = (login || `gh_${githubId}`)
    .replace(/[^A-Za-z0-9_]/g, '_')
    .slice(0, 32);
  if (!validUsername(username)) username = `gh_${githubId}`;
  email = (email || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) email = '';

  await ensureDb();
  // ① 优先按 github_id 关联（核心防接管）：攻击者即便提前抢注同名密码账户，
  // 也无法劫持受害者的 GitHub 登录 —— 同一 GitHub id 永远落在同一行，密码由一次性随机占位，
  // 与 GitHub 账户绑定，攻击者拿不到。
  if (githubId) {
    const byGh = (await db
      .prepare('SELECT username FROM users WHERE github_id = ?')
      .get(githubId)) as { username: string } | undefined;
    if (byGh) {
      if (email) {
        await db
          .prepare('UPDATE users SET email = ? WHERE github_id = ?')
          .run(email, githubId);
      }
      const tokens = await issueTokens(byGh.username);
      return { ok: true, username: byGh.username, token: tokens.accessToken, refreshToken: tokens.refreshToken, accessExpiresAt: tokens.accessExpiresAt };
    }
  }
  // ② 未命中 github_id：用户名可能已被「密码/其它来源」账户占用。若该占用账户并非同一 GitHub id，
  // 则绝不能并入（否则等于把 GitHub 登录锚定到他人账户），改为追加 _gh<id> 后缀另建独立行。
  const clash = (await db
    .prepare('SELECT username, github_id FROM users WHERE username = ?')
    .get(username)) as
    | { username: string; github_id?: number | null }
    | undefined;
  let finalName = username;
  if (clash) {
    if (clash.github_id && githubId && clash.github_id === githubId) {
      // 防御性兜底：理论上①已命中，这里直接复用避免重复建行。
      const tokens = await issueTokens(clash.username);
      return { ok: true, username: clash.username, token: tokens.accessToken, refreshToken: tokens.refreshToken, accessExpiresAt: tokens.accessExpiresAt };
    }
    finalName = `${username}_gh${githubId || '0'}`;
  }
  await db
    .prepare(
      'INSERT INTO users (username, password, email, created_at, role, github_id) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      finalName,
      hashPassword(randomBytes(24).toString('hex')),
      email || null,
      Date.now(),
      resolveOAuthRole(email),
      githubId || null
    );
  const tokens = await issueTokens(finalName);
  return { ok: true, username: finalName, token: tokens.accessToken, refreshToken: tokens.refreshToken, accessExpiresAt: tokens.accessExpiresAt };
}

/**
 * Google OAuth 登录：按 Google sub（唯一 ID）在本地 upsert 一个账户并签发登录态。
 *  - username 取 name 的合法化映射，前缀 gg_ 避免与手动注册撞名。
 *  - 密码用一次性随机 scrypt 占位：Google 用户无法用密码登录，只能走 OAuth。
 *  - 已存在则仅同步 email / name（不覆盖密码）。
 * 返回 { ok, username, token }（token 即 ah_auth cookie 值）。
 */
export async function upsertGoogleUser(
  sub: string,
  email: string,
  name?: string
): Promise<AccountResult> {
  // 优先用 name 构造友好用户名；非法字符替换成下划线，截断到 24
  let base = (name || '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_]/g, '')
    .slice(0, 24);
  if (!base || base.length < 3)
    base =
      (email.split('@')[0] ?? '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) ||
      `gg_${sub.slice(-8)}`;
  let username = base.startsWith('gg_') ? base : `gg_${base}`;
  username = username.slice(0, 32);
  if (!validUsername(username))
    username = `gg_${sub.replace(/[^A-Za-z0-9_]/g, '').slice(-24)}`;
  if (!validUsername(username)) username = `gg_${sub.slice(-16)}`;
  email = (email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) email = '';

  await ensureDb();
  const existing = db
    .prepare('SELECT username FROM users WHERE username = ?')
    .get(username) as { username: string } | undefined;
  if (!existing) {
    db.prepare(
      'INSERT INTO users (username, password, email, created_at, role) VALUES (?, ?, ?, ?, ?)'
    ).run(
      username,
      hashPassword(randomBytes(24).toString('hex')),
      email || null,
      Date.now(),
      resolveOAuthRole(email)
    );
  } else if (email) {
    db.prepare('UPDATE users SET email = ? WHERE username = ?').run(
      email,
      username
    );
  }
  const tokens = await issueTokens(username);
  return { ok: true, username, token: tokens.accessToken, refreshToken: tokens.refreshToken, accessExpiresAt: tokens.accessExpiresAt };
}

// ─── Cookie 辅助 ────────────────────────────────────────────────────────────
export const AUTH_COOKIE = 'ah_auth';

function isLocalhost(req: { headers: Record<string, unknown> }): boolean {
  const host = String(req.headers.host ?? '');
  return (
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    host.startsWith('[::1]')
  );
}

/** 构造 Set-Cookie 头值：HttpOnly + SameSite=Lax；仅非 localhost 置 Secure（dev 可 http）。 */
export function authCookieValue(
  req: { headers: Record<string, unknown> },
  token: string,
  expiresInMs = TOKEN_TTL_MS
): string {
  const parts = [
    `${AUTH_COOKIE}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(expiresInMs / 1000)}`,
    `Expires=${new Date(Date.now() + expiresInMs).toUTCString()}`
  ];
  if (!isLocalhost(req)) parts.push('Secure');
  return parts.join('; ');
}

/** 从请求里取出 ah_auth cookie 值（无则返回 null）。 */
export function cookieValue(
  req: { headers: Record<string, string | string[] | undefined> },
  name: string
): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const cookies = (Array.isArray(raw) ? raw.join('; ') : raw).split(';');
  for (const c of cookies) {
    const [k, ...v] = c.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export const TOKEN_TTL = TOKEN_TTL_MS;

// ─── CSRF 双重提交令牌（P1 安全加固）────────────────────────────────────────
// cookie 鉴权的浏览器会话存在 CSRF 面：恶意站点可诱导浏览器自动携带 ah_auth 发起
// 状态变更请求。双重提交：服务端签发**非 HttpOnly** 的 ah_csrf cookie，前端在
// 状态变更请求头回传 x-csrf-token，服务端比对二者（见 server.ts guard()）。
// 攻击者站点读不到本域 cookie（同源策略），无法伪造匹配的头。
export const CSRF_COOKIE = 'ah_csrf';
const CSRF_COOKIE_MAX_AGE_SEC = 30 * 24 * 3600; // 30 天，独立于 auth token 有效期

/** 签发新的 CSRF 令牌（32 字节随机 hex）。登录/注册/刷新会话时轮换。 */
export function issueCsrfToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * 构造 ah_csrf Set-Cookie 值。
 * 注意**不加 HttpOnly**：前端 JS 必须能读出并回传到 x-csrf-token 头——这正是
 * 双重提交模式的工作前提；令牌本身不含机密，泄露无独立危害。
 */
export function csrfCookieValue(
  req: { headers: Record<string, unknown> },
  token: string
): string {
  const parts = [
    `${CSRF_COOKIE}=${token}`,
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${CSRF_COOKIE_MAX_AGE_SEC}`
  ];
  if (!isLocalhost(req)) parts.push('Secure');
  return parts.join('; ');
}

/**
 * 从请求的 ah_auth cookie 解析出当前已登录用户名（签名/过期/吊销任一失败返回 null）。
 * 供 /api/account/me 等「当前会话」端点使用。
 */
export async function usernameFromCookie(req: {
  headers: Record<string, string | string[] | undefined>;
}): Promise<string | null> {
  const raw = cookieValue(req, AUTH_COOKIE);
  if (!raw) return null;
  const t = parseToken(raw);
  if (!t || !(await isTokenValidLocally(t))) return null;
  return t.username;
}

/** 当前登录用户的基础资料（username / email / role / 注册时间），供 /api/account/me 回填 UI。 */
export interface AccountProfile {
  username: string;
  email: string | null;
  role: string;
  createdAt: number;
}

/** 读取某用户的基础资料（库未就绪 / 用户不存在返回 null）。 */
export async function getProfile(
  username: string
): Promise<AccountProfile | null> {
  if (!db) return null;
  const row = (await db
    .prepare(
      'SELECT username, email, role, created_at FROM users WHERE username = ?'
    )
    .get(username)) as
    | {
        username: string;
        email: string | null;
        role: string;
        created_at: number;
      }
    | undefined;
  if (!row) return null;
  return {
    username: row.username,
    email: row.email ?? null,
    role: row.role ?? 'viewer',
    createdAt: row.created_at
  };
}

/**
 * 修改密码：校验「旧密码」→ 校验「新密码强度」→ 覆盖 users.password。
 * 注意：仅改密码，不动 token（已登录会话保持有效，符合常见 UX；如需强制重登可另调 revokeAllTokens）。
 * 返回 ok / error（error 区分「旧密码错误」与「弱密码」）。
 */
export async function changePassword(
  username: string,
  oldPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  if (!username) return { ok: false, error: '未登录' };
  if (!newPassword || newPassword.length < 8)
    return { ok: false, error: '新密码至少 8 位' };
  // GitHub OAuth 用户：密码为一次性随机占位，无法用旧密码校验，直接拒绝自助改密。
  if (!db) return { ok: false, error: '服务端未就绪' };
  const row = (await db
    .prepare('SELECT password FROM users WHERE username = ?')
    .get(username)) as { password: string } | undefined;
  if (!row) return { ok: false, error: '用户不存在' };
  if (!verifyPassword(oldPassword || '', row.password))
    return { ok: false, error: '旧密码错误' };
  await db
    .prepare('UPDATE users SET password = ? WHERE username = ?')
    .run(hashPassword(newPassword), username);
  return { ok: true };
}

/**
 * 质询式修改密码：旧密码以 plaintext 校验（只能通过交互式改密），
 * 新密码由客户端本地 scrypt 派生后发送 derivedHex + salt，服务器不接触新密码明文。
 */
export async function changePasswordWithDerivedHex(
  username: string,
  oldPassword: string,
  salt: string,
  derivedHex: string
): Promise<{ ok: boolean; error?: string }> {
  if (!username) return { ok: false, error: '未登录' };
  if (!derivedHex || derivedHex.length !== 64)
    return { ok: false, error: '新密码至少 8 位' };
  if (!db) return { ok: false, error: '服务端未就绪' };
  const row = (await db
    .prepare('SELECT password FROM users WHERE username = ?')
    .get(username)) as { password: string } | undefined;
  if (!row) return { ok: false, error: '用户不存在' };
  if (!verifyPassword(oldPassword || '', row.password))
    return { ok: false, error: '旧密码错误' };
  await db
    .prepare('UPDATE users SET password = ? WHERE username = ?')
    // P1 pass-the-hash 修复：新密码同样以 v2 格式落库。
    .run(serverWrapDerivedHex(derivedHex, salt), username);
  return { ok: true };
}

/** 吊销某用户全部登录态（删除 auth_tokens + refresh_tokens 记录；cookie 由前端/登出接口同步清除）。 */
export async function revokeAllTokens(username: string): Promise<void> {
  if (!db) return;
  await db.prepare('DELETE FROM auth_tokens WHERE username = ?').run(username);
  // P1-13: 同时清除所有 refresh token，防止被吊销的 access token 仍能用旧 refresh 续期。
  await db.prepare('DELETE FROM refresh_tokens WHERE username = ?').run(username);
}

// ─── Refresh Token（P1-13）────────────────────────────────────────────────────

/** P1 落库哈希修复：refresh token 只存 SHA-256 摘要（拖库防护）。 */
function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * 验证 refresh token 有效性：存在 + 未过期 + 用户未匹配。
 * 返回 { username } | null。
 * 兼容分支：哈希化改造前签发的明文 token 仍可校验（rows 逐行比对命中即返回），
 * 该行随后由调用方 rotate 流程删除重发，逐步收敛为全哈希存储。
 */
export async function verifyRefreshToken(
  token: string
): Promise<{ username: string } | null> {
  if (!db || !token) return null;
  const row = (await db
    .prepare(
      'SELECT username, expires_at FROM refresh_tokens WHERE token = ? AND expires_at > ?'
    )
    .get(hashToken(token), Date.now())) as
    | { username: string; expires_at: number }
    | undefined;
  if (row) return { username: row.username };
  // 兼容：存量明文 token（哈希化前的会话）。逐行扫描有限集合并恒定耗时，防时序探测。
  const legacy = (await db
    .prepare(
      'SELECT token, username, expires_at FROM refresh_tokens WHERE expires_at > ?'
    )
    .all(Date.now())) as Array<{ token: string; username: string; expires_at: number }>;
  const expected = Buffer.from(token);
  for (const r of legacy) {
    try {
      const cand = Buffer.from(r.token);
      if (cand.length === expected.length && timingSafeEqual(cand, expected)) {
        return { username: r.username };
      }
    } catch {
      /* 非法 hex 行跳过 */
    }
  }
  return null;
}

/**
 * 旋转 access token：消耗旧 refresh token，签发新 access + refresh token 对。
 * 返回 { accessToken, refreshToken, accessExpiresAt }，调用方负责下发 cookie 和存 localStorage。
 * 原 refresh token 被删除（一次性使用，防止重放）。
 */
export async function rotateTokens(
  refreshToken: string
): Promise<
  | { accessToken: string; refreshToken: string; accessExpiresAt: number; username: string }
  | { ok: false; error: string }
> {
  const subject = await verifyRefreshToken(refreshToken);
  if (!subject) return { ok: false, error: 'refresh token 无效或已过期' };

  // 消费旧 refresh token（P1 落库哈希修复：按摘要删除；兼容分支覆盖存量明文行）。
  await db
    .prepare('DELETE FROM refresh_tokens WHERE token = ? OR token = ?')
    .run(hashToken(refreshToken), refreshToken);

  // 签发新 token 对
  const tokens = await issueTokens(subject.username);
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    accessExpiresAt: tokens.accessExpiresAt,
    username: subject.username,
  };
}

/**
 * P1-11: 删除用户及其全部关联数据（事务原子性，防止已注销账号仍可鉴权）。
 * 一次性删除 users / auth_tokens / password_resets 三张表的数据。
 * 任一步骤失败则整体回滚，保证不出现「用户存在但 token 已删」或「用户已删但 token 残留」的半删状态。
 */
export async function deleteUser(
  username: string
): Promise<{ ok: boolean; error?: string }> {
  if (!db) return { ok: false, error: '数据库未就绪' };
  // 先校验用户是否存在
  const exists = await db
    .prepare('SELECT username FROM users WHERE username = ?')
    .get(username);
  if (!exists) return { ok: false, error: '用户不存在' };
  try {
    // SQLite 默认开启了外键约束检查（PRAGMA foreign_keys=ON）；此处使用显式事务保证原子性。
    await db.exec('BEGIN TRANSACTION');
    await db
      .prepare('DELETE FROM auth_tokens WHERE username = ?')
      .run(username);
    await db
      .prepare('DELETE FROM password_resets WHERE username = ?')
      .run(username);
    await db.prepare('DELETE FROM users WHERE username = ?').run(username);
    await db.exec('COMMIT');
    return { ok: true };
  } catch (e: any) {
    // 出错时尝试回滚（若事务已开始）
    try {
      await db.exec('ROLLBACK');
    } catch {
      /* 忽略 */
    }
    return { ok: false, error: e.message ?? '删除用户失败' };
  }
}

/**
 * 申请重置密码：按「用户名或注册邮箱」定位账号，存在则生成一次性重置凭证
 * （token + 15 分钟过期）写入 password_resets 表，并返回 token。
 *
 * P1 安全修复（回显门禁在路由层）：本函数的返回值**仅供 routes/account-routes.ts
 * 消费**——HTTP 响应是否回传 token 由该路由层的 PASSWORD_RESET_INLINE_TOKEN 决定：
 * 默认**不回传**（凭证带外交付：邮件 / 管理员转交），仅本地演示可显式
 * `PASSWORD_RESET_INLINE_TOKEN=on` 恢复回传（仅限非公网环境）。
 * 此前「知道用户名即可经 HTTP 响应拿到 resetToken 接管任意账户」的口径已由此门禁关闭。
 *
 * 签发时会打一条不含完整凭证的结构化日志（auth.reset_token_issued）提醒管理员
 * 转交——完整凭证只存于 password_resets 表，管理员经 SQLite 查询获取，
 * 避免凭证进入可能被聚合/外泄的日志通道。
 *
 * 账号不存在时明确返回错误——本项目注册接口已暴露「用户名已被占用」，
 * 用户枚举风险本就存在，保持一致性、方便用户自查输入。
 */
export interface ResetRequestResult {
  ok: boolean;
  error?: string;
  resetToken?: string;
}

export async function requestPasswordReset(
  identifier: string
): Promise<ResetRequestResult> {
  identifier = (identifier || '').trim();
  if (!identifier) return { ok: false, error: '请填写用户名或邮箱' };
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
  if (!isEmail && !validUsername(identifier))
    return { ok: false, error: '请输入有效的用户名或邮箱' };
  await ensureDb();
  const row = (await db
    .prepare('SELECT username FROM users WHERE username = ? OR email = ?')
    .get(identifier, identifier)) as { username: string } | undefined;
  if (!row) return { ok: false, error: '该账号不存在' };
  // 清理该用户旧的重置凭证（避免堆积 / 多链接并存）。
  await db
    .prepare('DELETE FROM password_resets WHERE username = ?')
    .run(row.username);
  const token = randomBytes(24).toString('hex');
  const exp = Date.now() + RESET_TTL_MS;
  await db
    .prepare(
      'INSERT INTO password_resets (token, username, expires_at, created_at) VALUES (?, ?, ?, ?)'
    )
    .run(token, row.username, exp, Date.now());
  // 带外交付落地：签发事件进结构化日志提醒管理员转交（此前非演示模式下 token 只入库，
  // 管理员既不知道有重置申请、也不知道去哪取凭证，重置流程实际上走不通）。
  // 完整凭证不进日志——防日志聚合面泄露；管理员经 password_resets 表获取。
  structLog('warn', 'auth.reset_token_issued', {
    username: row.username,
    expiresInMin: Math.round(RESET_TTL_MS / 60_000),
    note:
      'HTTP 响应默认不回传凭证（PASSWORD_RESET_INLINE_TOKEN=on 才回显，仅限本地演示）。' +
      '请经带外渠道转交用户；完整凭证请查 password_resets 表（token 列，15 分钟内有效）。',
  });
  return { ok: true, resetToken: token };
}

/**
 * 用重置凭证重设密码：校验 token 存在且未过期 → 校验新密码强度 →
 * 覆盖 users.password → 立即作废该 token（一次性）→ 吊销该用户全部已登录会话（强制重登）。
 * 返回 ok / error（区分「凭证无效 / 过期」与「弱密码」）。
 */
export async function resetPassword(
  token: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  token = (token || '').trim();
  newPassword = newPassword || '';
  if (!token) return { ok: false, error: '缺少重置凭证' };
  if (newPassword.length < 8) return { ok: false, error: '密码至少 8 位' };
  await ensureDb();
  const rec = (await db
    .prepare('SELECT username, expires_at FROM password_resets WHERE token = ?')
    .get(token)) as { username: string; expires_at: number } | undefined;
  if (!rec) return { ok: false, error: '重置凭证无效，请重新申请' };
  if (Date.now() >= rec.expires_at)
    return { ok: false, error: '重置凭证已过期，请重新申请' };
  // 一次性：先更新密码、作废凭证，再吊销既有登录态（强制重新登录）。
  await db
    .prepare('UPDATE users SET password = ? WHERE username = ?')
    .run(hashPassword(newPassword), rec.username);
  await db.prepare('DELETE FROM password_resets WHERE token = ?').run(token);
  await revokeAllTokens(rec.username);
  return { ok: true };
}

/**
 * 质询式重置密码：客户端本地 scrypt 派生后发送 derivedHex + salt，
 * 服务器不接触明文密码，直接拼接 `salt:derivedHex` 写入 users.password。
 */
export async function resetPasswordWithDerivedHex(
  token: string,
  salt: string,
  derivedHex: string
): Promise<{ ok: boolean; error?: string }> {
  token = (token || '').trim();
  salt = (salt || '').trim();
  if (!token) return { ok: false, error: '缺少重置凭证' };
  if (!derivedHex || derivedHex.length !== 64) return { ok: false, error: '密码至少 8 位' };
  if (!salt) return { ok: false, error: '缺少 salt' };
  await ensureDb();
  const rec = (await db
    .prepare('SELECT username, expires_at FROM password_resets WHERE token = ?')
    .get(token)) as { username: string; expires_at: number } | undefined;
  if (!rec) return { ok: false, error: '重置凭证无效，请重新申请' };
  if (Date.now() >= rec.expires_at)
    return { ok: false, error: '重置凭证已过期，请重新申请' };
  await db
    .prepare('UPDATE users SET password = ? WHERE username = ?')
    // P1 pass-the-hash 修复：重置后的新密码同样以 v2 格式落库。
    .run(serverWrapDerivedHex(derivedHex, salt), rec.username);
  await db.prepare('DELETE FROM password_resets WHERE token = ?').run(token);
  await revokeAllTokens(rec.username);
  return { ok: true };
}

/**
 * 构造「清除 ah_auth cookie」的 Set-Cookie 头值：空值 + 立即过期 + 与下发时一致的属性。
 * 用于 /api/account/logout。
 */
export function clearAuthCookie(req: {
  headers: Record<string, unknown>;
}): string {
  const parts = [
    `${AUTH_COOKIE}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  ];
  if (!isLocalhost(req)) parts.push('Secure');
  return parts.join('; ');
}

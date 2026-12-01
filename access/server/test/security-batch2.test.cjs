'use strict';
// 安全加固第二批回归：
//  1. proxy SSO 的可信网段只认 socket 对端地址，X-Forwarded-For 不能伪造；
//  2. proxy HMAC 必须覆盖 user/groups/email/ts（只签 user 可篡改组提权）；
//  3. 插件升级清单必须通过 validatePluginManifest + 验签（拦住任意 entry 加载）；
//  4. 浏览器沙箱会话按 owner 隔离（列表/详情/删除不得越权）。
const test = require('node:test');
const assert = require('node:assert');
const { createHmac } = require('node:crypto');

const { ProxyAuthorizer } = require('../dist/sso');
const { RoleBasedAuthorizer } = require('../dist/authz');
const {
  resolveUpgradeManifest
} = require('../dist/plugin-bootstrap');
const { LocalSandboxManager, setSandboxManager } = require('../dist/browser-sandbox');
const { handleCollabRoutes } = require('../dist/routes/collab-routes');

const { PluginLoader, AgentRegistry, VolatileAgentStore, signManifest } = require(
  '@agent-harness/core'
);

const MAPPING = { admin: ['admins'], operator: ['ops'], viewer: ['viewers'] };

function proxyAuthz() {
  return new ProxyAuthorizer({
    mapping: MAPPING,
    policy: new RoleBasedAuthorizer({ tokens: {} })
  });
}

function fakeReq(headers, remoteAddress = '127.0.0.1') {
  return { headers, socket: { remoteAddress }, url: '/' };
}

function signProxy(secret, user, groups, email, ts) {
  return createHmac('sha256', secret)
    .update(JSON.stringify([user, groups, email, ts]))
    .digest('hex');
}

function clearProxyEnv() {
  delete process.env.PROXY_HMAC_SECRET;
  delete process.env.PROXY_TRUSTED_PROXY_CIDRS;
  delete process.env.PROXY_HMAC_MAX_SKEW_MS;
}

function clearPluginUpgradeEnv() {
  delete process.env.PLUGIN_MANIFEST_SECRET;
  delete process.env.PLUGIN_MANIFEST_SIG_SCHEME;
  delete process.env.PLUGIN_ALLOW_UNSIGNED_UPGRADE;
  delete process.env.PLUGIN_REGISTRY_URL;
}

test.afterEach(() => {
  clearProxyEnv();
  clearPluginUpgradeEnv();
  setSandboxManager(null);
});

test('proxy CIDR：X-Forwarded-For 伪造 127.0.0.1 不能再绕过可信网段', async () => {
  clearProxyEnv();
  process.env.PROXY_TRUSTED_PROXY_CIDRS = '10.0.0.0/8';
  const a = proxyAuthz();
  const headers = {
    'x-forwarded-user': 'alice',
    'x-forwarded-groups': 'admins',
    'x-forwarded-for': '127.0.0.1'
  };
  assert.equal(await a.authenticate(fakeReq(headers, '203.0.113.9')), null);
  const ok = await a.authenticate(fakeReq(headers, '10.1.2.3'));
  // 只有 socket 对端落在可信网段时才通过；XFF 不再参与判定。
  assert.equal(ok.sub, 'alice');
  // IPv4-mapped IPv6 形式同样归一化识别。
  const mapped = await a.authenticate(fakeReq(headers, '::ffff:10.1.2.3'));
  assert.equal(mapped?.sub, 'alice');
});

test('proxy HMAC：必须覆盖 user+groups+email+ts，篡改组 / 旧式 user-only 签名均拒绝', async () => {
  clearProxyEnv();
  const secret = 'proxy-secret';
  process.env.PROXY_HMAC_SECRET = secret;
  const ts = String(Date.now());
  const email = 'alice@example.com';
  const sig = signProxy(secret, 'alice', 'viewers', email, ts);
  const base = {
    'x-forwarded-user': 'alice',
    'x-forwarded-groups': 'viewers',
    'x-forwarded-email': email,
    'x-forwarded-timestamp': ts,
    'x-forwarded-signature': sig
  };
  const a = proxyAuthz();
  // 原样请求 → viewer
  let ctx = await a.authenticate(fakeReq({ ...base }));
  assert.equal(ctx.role, 'viewer');

  // 篡改 groups 为 admins（保留对 viewers 的合法签名）→ 拒绝
  ctx = await a.authenticate(fakeReq({ ...base, 'x-forwarded-groups': 'admins' }));
  assert.equal(ctx, null);

  // 旧实现只签 user：同一签名不能再用（必须连同 groups/email/ts 一起签）
  const legacy = createHmac('sha256', secret).update('alice').digest('hex');
  ctx = await a.authenticate(fakeReq({ ...base, 'x-forwarded-signature': legacy }));
  assert.equal(ctx, null);

  // 过期时间戳 → 拒绝（防重放）
  const staleTs = String(Date.now() - 10 * 60 * 1000);
  const staleSig = signProxy(secret, 'alice', 'viewers', email, staleTs);
  ctx = await a.authenticate(
    fakeReq({ ...base, 'x-forwarded-timestamp': staleTs, 'x-forwarded-signature': staleSig })
  );
  assert.equal(ctx, null);
});

test('插件升级：未验签的内联 manifest 默认拒绝，valid 签名才放行', async () => {
  clearPluginUpgradeEnv();
  const manifest = { id: 'memo', version: '9.9.9', capabilities: [] };
  await assert.rejects(
    () => resolveUpgradeManifest('memo', { manifest }),
    /unsigned\/unverified manifest/
  );

  process.env.PLUGIN_MANIFEST_SECRET = 'manifest-secret';
  await assert.rejects(
    () => resolveUpgradeManifest('memo', { manifest, signature: 'deadbeef' }),
    /signature verification failed/
  );
  const signature = signManifest(manifest, process.env.PLUGIN_MANIFEST_SECRET);
  const trusted = await resolveUpgradeManifest('memo', { manifest, signature });
  assert.equal(trusted.version, '9.9.9');

  // id 不匹配（拿 memo 的签名去升级别的插件）必须拒绝。
  await assert.rejects(
    () => resolveUpgradeManifest('other', { manifest, signature }),
    /id mismatch/
  );

  // 即使显式允许 unsigned，也不能绕过清单结构校验。
  clearPluginUpgradeEnv();
  process.env.PLUGIN_ALLOW_UNSIGNED_UPGRADE = 'on';
  await assert.rejects(
    () => resolveUpgradeManifest('memo', { manifest: { id: 'memo', version: '1.0.0' } }),
    /manifest validation failed/
  );
});

test('插件升级：registry 清单无签名默认拒绝（UI upgrade 供应链）', async () => {
  clearPluginUpgradeEnv();
  const manifest = { id: 'memo', version: '2.0.0', capabilities: [] };
  const origFetch = global.fetch;
  try {
    global.fetch = async () => ({
      ok: true,
      json: async () => ({ plugins: [{ id: 'memo', version: '2.0.0', manifest }] })
    });
    process.env.PLUGIN_REGISTRY_URL = 'https://registry.example.com';
    await assert.rejects(
      () => resolveUpgradeManifest('memo', { version: 'latest' }),
      /unsigned\/unverified manifest/
    );
  } finally {
    global.fetch = origFetch;
  }
});

test('PluginLoader.upgrade：清单结构非法时拒绝替换（防御性校验）', async () => {
  const loader = new PluginLoader({
    registry: new AgentRegistry(new VolatileAgentStore())
  });
  const valid = { id: 'p', version: '1.0.0', capabilities: [] };
  await loader.install(valid);
  await assert.rejects(
    () => loader.upgrade('p', { id: 'p', capabilities: [] }),
    /manifest validation failed/
  );
});

test('浏览器沙箱：list/get/destroy 按 owner 隔离，跨用户 IDOR 返回 404/false', async () => {
  const m = new LocalSandboxManager();
  setSandboxManager(m);
  const alice = await m.create({ owner: 'alice', targetUrl: 'https://alice.example' });
  const bob = await m.create({ owner: 'bob', targetUrl: 'https://bob.example' });

  assert.deepEqual(m.list('alice').map((s) => s.id), [alice.id]);
  assert.equal(m.get(bob.id, 'alice'), undefined);
  assert.equal(m.destroy(bob.id, 'alice'), false);
  assert.ok(m.get(bob.id, 'bob'), '越权删除不得影响他人会话');

  const res = {
    status: null,
    body: '',
    writeHead(code) {
      this.status = code;
    },
    end(chunk) {
      this.body += chunk ?? '';
    }
  };
  const deps = {
    guard: async () => ({ sub: 'alice', role: 'viewer', token: 't' }),
    auditAction: () => {},
    workspaceStore: {
      list: () => [],
      get: () => undefined,
      create: async () => ({}),
      update: () => undefined,
      remove: () => false
    }
  };

  // 列表只返回 alice 自己的会话
  let handled = await handleCollabRoutes(
    { method: 'GET', headers: {}, url: '/api/sandbox/sessions' },
    res,
    new URL('http://localhost/api/sandbox/sessions'),
    '/api/sandbox/sessions',
    deps
  );
  assert.equal(handled, true);
  assert.equal(JSON.parse(res.body).items.length, 1);
  assert.equal(JSON.parse(res.body).items[0].owner, 'alice');

  // 读他人会话详情 → 404（不泄露元数据）
  res.status = null;
  res.body = '';
  handled = await handleCollabRoutes(
    { method: 'GET', headers: {}, url: `/api/sandbox/sessions/${bob.id}` },
    res,
    new URL(`http://localhost/api/sandbox/sessions/${bob.id}`),
    `/api/sandbox/sessions/${bob.id}`,
    deps
  );
  assert.equal(handled, true);
  assert.equal(res.status, 404);
});

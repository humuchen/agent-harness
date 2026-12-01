'use strict';
// 安全加固第三批回归：
//  1. egress 私网判定覆盖 IPv4-mapped IPv6 十六进制/完整写法，strict 模式不可 SSRF 回环；
//  2. OIDC 必须携带有限 exp（缺失/过期/NaN 一律拒绝）；
//  3. workspace PATCH 仅 owner/admin，且 tenantId 参与访问判定；
//  4. 锁定阈值非法值回落到安全默认，不得因 NaN 静默关闭锁定。
const test = require('node:test');
const assert = require('node:assert');
const { createHmac } = require('node:crypto');

const { isPrivateIp, checkEgressAsync } = require('@agent-harness/core');
const { OidcAuthorizer } = require('../dist/sso');
const { RoleBasedAuthorizer } = require('../dist/authz');
const { lockoutEnvInt } = require('../dist/accounts');
const { handleCollabRoutes } = require('../dist/routes/collab-routes');

function fakeRes() {
  return {
    status: null,
    headers: null,
    body: '',
    writeHead(code, headers) {
      this.status = code;
      this.headers = headers;
    },
    end(chunk) {
      this.body += chunk ?? '';
    }
  };
}

function bodyReq(body, method = 'PATCH') {
  const req = {
    method,
    headers: {},
    url: '/api/workspaces/w1',
    socket: { remoteAddress: '127.0.0.1' }
  };
  req[Symbol.asyncIterator] = async function* () {
    yield Buffer.from(JSON.stringify(body));
  };
  return req;
}

test('egress：IPv4-mapped IPv6 回环/内网写法一律判私网（strict 模式不可绕过）', async () => {
  assert.equal(isPrivateIp('::ffff:7f00:1'), true, '::ffff:7f00:1 应判私网');
  assert.equal(isPrivateIp('0:0:0:0:0:ffff:127.0.0.1'), true, '完整 mapped 写法应判私网');
  assert.equal(isPrivateIp('::ffff:10.0.0.1'), true);
  assert.equal(isPrivateIp('::ffff:8.8.8.8'), false, '公网 mapped 不应误判');
  assert.equal(isPrivateIp('fd00::1'), true, 'ULA 应判私网');
  assert.equal(isPrivateIp('fe80::1'), true, '链路本地应判私网');
  assert.equal(isPrivateIp('2001:4860:4860::8888'), false, '公网 IPv6 不应误判');

  const strict = { mode: 'denylist', deniedDomains: [], allowPrivateNetwork: false };
  assert.match(
    (await checkEgressAsync('http://[::ffff:7f00:1]/', strict)) || '',
    /private network/,
    'strict 模式应拒绝 mapped 回环'
  );
  assert.equal(await checkEgressAsync('http://[2001:4860:4860::8888]/', strict), null);
});

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function hs256Token(payload, secret) {
  const head = b64url({ alg: 'HS256', typ: 'JWT', kid: 'k1' });
  const body = b64url(payload);
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

test('OIDC：缺失 exp / 过期 exp 一律拒绝，合法 exp 正常映射角色', async () => {
  process.env.OIDC_JWKS = JSON.stringify([{ kty: 'oct', kid: 'k1' }]);
  process.env.OIDC_CLIENT_SECRET = 'oidc-secret';
  delete process.env.OIDC_ISSUER;
  delete process.env.OIDC_AUDIENCE;
  delete process.env.OIDC_CLIENT_ID;
  try {
    const a = new OidcAuthorizer({
      mapping: { admin: ['admins'], operator: [], viewer: [] },
      policy: new RoleBasedAuthorizer({ tokens: {} })
    });
    const req = (token) => ({
      headers: { authorization: `Bearer ${token}` },
      url: '/',
      socket: { remoteAddress: '127.0.0.1' }
    });
    const base = { sub: 'alice', preferred_username: 'alice', groups: ['admins'] };

    // 无 exp → 拒绝（此前会被视为永不过期）
    assert.equal(await a.authenticate(req(hs256Token(base, 'oidc-secret'))), null);
    // 已过期 → 拒绝
    assert.equal(
      await a.authenticate(
        req(hs256Token({ ...base, exp: Math.floor(Date.now() / 1000) - 60 }, 'oidc-secret'))
      ),
      null
    );
    // 合法 exp → admin
    const ok = await a.authenticate(
      req(hs256Token({ ...base, exp: Math.floor(Date.now() / 1000) + 300 }, 'oidc-secret'))
    );
    assert.equal(ok?.role, 'admin');
    assert.equal(ok?.sub, 'alice');
  } finally {
    delete process.env.OIDC_JWKS;
    delete process.env.OIDC_CLIENT_SECRET;
  }
});

function workspaceHarness() {
  const ws = {
    id: 'w1',
    name: 'team',
    owner: 'alice',
    members: ['alice', 'bob'],
    skills: [],
    tenantId: 't1',
    createdAt: 1,
    updatedAt: 1
  };
  const updates = [];
  const store = {
    kind: 'volatile',
    list: () => [ws],
    get: (id) => (id === 'w1' ? ws : undefined),
    create: () => ws,
    update: (id, patch) => {
      updates.push(patch);
      Object.assign(ws, patch);
      return ws;
    },
    remove: () => false
  };
  return { ws, updates, store };
}

test('workspace：成员不能 PATCH 治理字段，owner 可以；跨租户一律拒绝', async () => {
  const { updates, store } = workspaceHarness();
  const depsFor = (ctx) => ({
    guard: async () => ctx,
    auditAction: () => {},
    workspaceStore: store
  });

  // bob 是成员但不是 owner（viewer）→ PATCH 拒绝
  let res = fakeRes();
  let handled = await handleCollabRoutes(
    bodyReq({ members: ['bob'], quota: { maxRunsPerDay: 999 } }),
    res,
    new URL('http://localhost/api/workspaces/w1'),
    '/api/workspaces/w1',
    depsFor({ sub: 'bob', role: 'viewer', tenantId: 't1', token: 't' })
  );
  assert.equal(handled, true);
  assert.match(res.body, /only owner or admin/);
  assert.equal(updates.length, 0, '成员不得改写 members/quota');

  // alice 是 owner → PATCH 放行
  res = fakeRes();
  handled = await handleCollabRoutes(
    bodyReq({ name: 'renamed' }),
    res,
    new URL('http://localhost/api/workspaces/w1'),
    '/api/workspaces/w1',
    depsFor({ sub: 'alice', role: 'operator', tenantId: 't1', token: 't' })
  );
  assert.equal(handled, true);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].name, 'renamed');

  // bob 换成 t2 租户（即使仍在 members 中）→ GET 拒绝
  res = fakeRes();
  handled = await handleCollabRoutes(
    { method: 'GET', headers: {}, url: '/api/workspaces/w1', socket: { remoteAddress: '127.0.0.1' } },
    res,
    new URL('http://localhost/api/workspaces/w1'),
    '/api/workspaces/w1',
    depsFor({ sub: 'bob', role: 'viewer', tenantId: 't2', token: 't' })
  );
  assert.equal(handled, true);
  assert.match(res.body, /forbidden/);
});

test('锁定配置：NaN/负数/空值不得静默关闭锁定', () => {
  process.env.AH_LOCKOUT_PROBE = 'abc';
  assert.equal(lockoutEnvInt('AH_LOCKOUT_PROBE', 5, true), 5);
  process.env.AH_LOCKOUT_PROBE = '-3';
  assert.equal(lockoutEnvInt('AH_LOCKOUT_PROBE', 5, true), 5);
  process.env.AH_LOCKOUT_PROBE = '0';
  assert.equal(lockoutEnvInt('AH_LOCKOUT_PROBE', 5, true), 0, '显式 0 仍允许关闭');
  assert.equal(lockoutEnvInt('AH_LOCKOUT_PROBE', 5, false), 5, '窗口不允许 0');
  process.env.AH_LOCKOUT_PROBE = '7';
  assert.equal(lockoutEnvInt('AH_LOCKOUT_PROBE', 5, true), 7);
  delete process.env.AH_LOCKOUT_PROBE;
});

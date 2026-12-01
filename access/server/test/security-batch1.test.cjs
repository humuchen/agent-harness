'use strict';
// 安全加固第一批回归：
//  1. 备份调度器脚本路径必须指向仓库根 scripts/backup-db.cjs（此前少上溯一级）；
//  2. /api/roles 需 policy:read 鉴权（此前完全公开）；
//  3. 改密使用 account:self 自助动作（此前误用 chat:write，viewer 恒 403）；
//  4. policy-editor 的动作白名单必须包含新增动作，否则保存策略文档会被误拒。
//
// 运行于已编译产物（dist）；与 server.test.cjs 同约定（先 build 再 test）。
const test = require('node:test');
const assert = require('node:assert');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

const { BACKUP_SCRIPT, scheduleBackup } = require('../dist/backup-scheduler');
const { RoleBasedAuthorizer } = require('../dist/authz');
const { allActions } = require('../dist/policy-editor');
const { handleMiscRoutes } = require('../dist/routes/misc-routes');
const { handleAccountRoutes } = require('../dist/routes/account-routes');

function fakeRes() {
  return {
    statusCode: null,
    headers: null,
    body: '',
    writeHead(code, headers) {
      this.statusCode = code;
      this.headers = headers;
    },
    end(chunk) {
      this.body += chunk ?? '';
    }
  };
}

test('备份脚本路径指向仓库根 scripts/backup-db.cjs 且文件存在', () => {
  assert.ok(
    BACKUP_SCRIPT.endsWith(join('scripts', 'backup-db.cjs')),
    `备份脚本路径应以 scripts/backup-db.cjs 结尾，实际: ${BACKUP_SCRIPT}`
  );
  assert.ok(existsSync(BACKUP_SCRIPT), `备份脚本不存在: ${BACKUP_SCRIPT}`);
  // 调度入口保持可调用（正常路径不抛异常）。
  assert.equal(typeof scheduleBackup, 'function');
});

test('account:self 授予全部角色，且不依赖 chat:write', () => {
  const authz = new RoleBasedAuthorizer({ tokens: {} });
  for (const role of ['admin', 'operator', 'viewer']) {
    const ctx = { token: 't', sub: role, role };
    assert.ok(authz.can(ctx, 'account:self'), `${role} 应拥有 account:self`);
  }
  const viewer = { token: 't', sub: 'v', role: 'viewer' };
  assert.ok(!authz.can(viewer, 'chat:write'), 'viewer 不应拥有 chat:write');
  assert.ok(
    allActions().includes('account:self'),
    'policy-editor 动作白名单应包含 account:self'
  );
});

test('GET /api/roles 经 guard 以 policy:read 鉴权', async () => {
  const calls = [];
  const handled = await handleMiscRoutes(
    { method: 'GET', headers: {}, url: '/api/roles' },
    fakeRes(),
    new URL('http://localhost/api/roles'),
    '/api/roles',
    {
      guard: async (_req, _res, action) => {
        calls.push(action);
        return null;
      },
      auditAction: () => {},
      authorizer: { describe: () => ({ mode: 'on', provider: 'token' }) }
    }
  );
  assert.equal(handled, true);
  assert.deepEqual(calls, ['policy:read']);
});

test('POST /api/account/change-password 经 guard 以 account:self 鉴权', async () => {
  const calls = [];
  const handled = await handleAccountRoutes(
    { method: 'POST', headers: {}, url: '/api/account/change-password' },
    fakeRes(),
    new URL('http://localhost/api/account/change-password'),
    '/api/account/change-password',
    {
      guard: async (_req, _res, action) => {
        calls.push(action);
        return null;
      },
      audit: () => {},
      clientIp: () => '127.0.0.1'
    }
  );
  assert.equal(handled, true);
  assert.deepEqual(calls, ['account:self']);
});

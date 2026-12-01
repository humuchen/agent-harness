// 安全加固第三批回归（RAG）：配置令牌 / JWT 后，/v1/health 与 /v1/metrics
// 必须认证（此前匿名可读取 chunk 数、缓存规模、队列与成本指标）；
// 未配置认证的本地/内网开放模式保持可达，避免破坏探针零配置体验。
const test = require('node:test');
const assert = require('node:assert/strict');

const { createRagServer } = require('../dist/server');
const { MemoryVectorStore } = require('../dist/store');
const { HashEmbedding } = require('../dist/embed');

function mkServer(opts = {}) {
  return createRagServer({
    port: 0,
    store: new MemoryVectorStore(16),
    provider: new HashEmbedding(16),
    ...opts
  });
}

async function baseUrl(srv) {
  await srv.listen();
  const addr = srv.server.address();
  return `http://127.0.0.1:${addr.port}`;
}

test('RAG health/metrics：配置静态令牌后匿名 401，带令牌 200；开放模式保持公开', async () => {
  const secured = mkServer({ tokens: new Map([['secret-a', 'acme']]) });
  const securedUrl = await baseUrl(secured);
  try {
    for (const path of ['/v1/health', '/v1/metrics']) {
      let r = await fetch(`${securedUrl}${path}`);
      assert.equal(r.status, 401, `${path} 匿名应 401`);
      r = await fetch(`${securedUrl}${path}`, {
        headers: { authorization: 'Bearer secret-a' }
      });
      assert.equal(r.status, 200, `${path} 带令牌应 200`);
    }
  } finally {
    await secured.close();
  }

  const open = mkServer();
  const openUrl = await baseUrl(open);
  try {
    for (const path of ['/v1/health', '/v1/metrics']) {
      const r = await fetch(`${openUrl}${path}`);
      assert.equal(r.status, 200, `${path} 开放模式应保持 200`);
    }
  } finally {
    await open.close();
  }
});

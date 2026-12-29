/**
 * 02-injection-and-ratelimit.js
 * 实验目标：
 *   1. SQL 注入 vs 参数化查询（内存迷你 SQL 引擎演示）
 *   2. NoSQL 注入（$ne 操作符绕过）vs 严格类型与键名校验
 *   3. 请求限流：对比“固定窗口计数器（临界突发漏洞）”与“令牌桶”，并在 HTTP 服务返回 429
 *
 * 运行：node 03-web-services/06-web-security/02-injection-and-ratelimit.js
 */

'use strict';

const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');

// 模拟用户表
const USERS = [
  { id: 1, username: 'admin', password: 'ultra-strong-password', role: 'admin' },
  { id: 2, username: 'alice', password: 'alice-password', role: 'user' },
];

/* -------------------- 1. SQL 注入演示 -------------------- */

// 危险写法：直接拼接 SQL 字符串
function buildUnsafeSql(username, password) {
  return `SELECT id, username, role FROM users WHERE username = '${username}' AND password = '${password}'`;
}

// 模拟数据库执行“已拼接的 SQL”——为了演示清楚，识别典型的 ' OR '1'='1 恒真注入
function executeRawSql(sql) {
  if (/'\s+OR\s+'1'='1/i.test(sql)) {
    // WHERE 条件被改成恒真，直接返回整张表（真实 MySQL/PG 就会这样把 admin 吐出去！）
    return USERS.map(({ id, username, role }) => ({ id, username, role }));
  }
  const m = sql.match(/username = '([^']*)' AND password = '([^']*)'/);
  if (!m) return [];
  const [, u, p] = m;
  return USERS.filter((row) => row.username === u && row.password === p).map(
    ({ id, username, role }) => ({ id, username, role }),
  );
}

// 安全写法：参数化查询（SQL 骨架与用户输入数据完全分离）
function executeParameterizedQuery(sqlTemplate, params) {
  if (sqlTemplate !== 'SELECT id, username, role FROM users WHERE username = ? AND password = ?') {
    throw new Error('未知模板');
  }
  const [username, password] = params;
  // 参数永远只被当作“纯字符串值”做等值比对，绝对不会被解析成 SQL 关键字！
  return USERS.filter((row) => row.username === username && row.password === password).map(
    ({ id, username, role }) => ({ id, username, role }),
  );
}

/* -------------------- 2. NoSQL 注入演示 -------------------- */

// 模拟 MongoDB 的 findOne 支持 { $ne: val } 操作符
function matchMongoFilter(doc, filter) {
  for (const [key, condition] of Object.entries(filter)) {
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      if ('$ne' in condition) {
        if (doc[key] === condition.$ne) return false;
      } else {
        return false;
      }
    } else if (doc[key] !== condition) {
      return false;
    }
  }
  return true;
}

function unsafeNoSqlLogin(body) {
  // 踩坑点：直接把 JSON body 里的字段丢给 MongoDB 查询！
  return USERS.find((u) => matchMongoFilter(u, { username: body.username, password: body.password }));
}

function safeNoSqlLogin(body) {
  // 防御：严格校验字段必须是纯字符串（杜绝对象操作符），并拒绝 $ / . 开头的危险键
  if (
    typeof body?.username !== 'string' ||
    typeof body?.password !== 'string' ||
    body.username.length === 0 ||
    body.password.length === 0
  ) {
    throw new Error('VALIDATION_ERROR: username 和 password 必须是非空字符串');
  }
  return USERS.find((u) => u.username === body.username && u.password === body.password);
}

/* -------------------- 3. 请求限流算法对比 -------------------- */

// 算法 A：固定窗口计数器（简单，但存在“临界突发双倍放行”缺陷）
class FixedWindowLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.windows = new Map();
  }

  allow(key, now = Date.now()) {
    const bucketId = Math.floor(now / this.windowMs);
    const entry = this.windows.get(key);
    if (!entry || entry.bucketId !== bucketId) {
      this.windows.set(key, { bucketId, count: 1 });
      return true;
    }
    if (entry.count >= this.limit) return false;
    entry.count += 1;
    return true;
  }
}

// 算法 B：令牌桶（平滑限流，同时允许合理的短时突发）
class TokenBucketLimiter {
  constructor(capacity, refillPerSec) {
    this.capacity = capacity;
    this.refillPerSec = refillPerSec;
    this.buckets = new Map();
  }

  consume(key, now = Date.now()) {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.capacity, lastRefill: now };
      this.buckets.set(key, bucket);
    }

    // 按流逝的时间补充令牌，最多不超过桶容量
    const elapsedSec = Math.max(0, (now - bucket.lastRefill) / 1000);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedSec * this.refillPerSec);
    bucket.lastRefill = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return {
        allowed: true,
        remaining: Math.floor(bucket.tokens),
        retryAfterSec: 0,
      };
    }

    const waitSec = (1 - bucket.tokens) / this.refillPerSec;
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.ceil(waitSec),
    };
  }
}

async function demoRateLimitHttp() {
  const limiter = new TokenBucketLimiter(3, 2); // 桶容量 3，每秒补充 2 个令牌
  const server = http.createServer((req, res) => {
    const clientIp = req.socket.remoteAddress || 'unknown';
    const result = limiter.consume(clientIp);

    res.setHeader('X-RateLimit-Limit', String(limiter.capacity));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(
        JSON.stringify({ error: 'TOO_MANY_REQUESTS', retryAfterSec: result.retryAfterSec }),
      );
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, remaining: result.remaining }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/api/data`;

  try {
    console.log('连续快速发送 5 个请求（桶容量 3，每秒补充 2）：');
    for (let i = 1; i <= 5; i += 1) {
      const res = await fetch(url);
      console.log(
        `  请求 #${i}: HTTP ${res.status} | Remaining=${res.headers.get('x-ratelimit-remaining')} | Retry-After=${res.headers.get('retry-after') || '-'}`,
      );
    }

    console.log('等待 600ms 让令牌桶补充至少 1 个令牌...');
    await delay(600);
    const recovered = await fetch(url);
    console.log(
      `  恢复后请求: HTTP ${recovered.status} | Remaining=${recovered.headers.get('x-ratelimit-remaining')}`,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    console.log('限流演示服务器已安全关闭。');
  }
}

async function main() {
  console.log('=== 1. SQL 注入 vs 参数化查询 ===');
  const attackUser = "admin' OR '1'='1";
  const attackPass = 'anything';
  const unsafeSql = buildUnsafeSql(attackUser, attackPass);
  console.log('危险拼接 SQL:', unsafeSql);
  console.log('拼接查询结果:', executeRawSql(unsafeSql), '<- 居然直接把 admin 绕出来了！');

  const safeResult = executeParameterizedQuery(
    'SELECT id, username, role FROM users WHERE username = ? AND password = ?',
    [attackUser, attackPass],
  );
  console.log('参数化查询结果:', safeResult, '<- 注入输入只被当作普通字符串，彻底免疫！\n');

  console.log('=== 2. NoSQL 注入（$ne 操作符绕过）vs 严格类型校验 ===');
  const noSqlPayload = { username: 'admin', password: { $ne: '' } };
  console.log('恶意 JSON Body:', JSON.stringify(noSqlPayload));
  const bypassed = unsafeNoSqlLogin(noSqlPayload);
  console.log('危险查询结果  :', bypassed ? `绕过成功！登录为 ${bypassed.username}` : '失败');
  try {
    safeNoSqlLogin(noSqlPayload);
  } catch (err) {
    console.log('安全校验拦截  :', err.message, '\n');
  }

  console.log('=== 3. 固定窗口限流的“临界突发”缺陷 ===');
  const fixed = new FixedWindowLimiter(3, 1000);
  // 模拟在第 0.99s 连续打 3 次，紧接着第 1.01s（仅仅 20ms 后）再打 3 次
  const times = [990, 992, 995, 1010, 1012, 1015];
  const passed = times.filter((t) => fixed.allow('user1', t)).length;
  console.log(`阈值是 3次/秒，但 25ms 跨窗口期间实际放行了 ${passed} 次（临界翻倍）！\n`);

  console.log('=== 4. 令牌桶限流 HTTP 服务（返回 429 + Retry-After）===');
  await demoRateLimitHttp();
}

main().catch((err) => {
  console.error('实验出错:', err);
  process.exitCode = 1;
});

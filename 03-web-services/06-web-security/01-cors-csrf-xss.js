/**
 * 01-cors-csrf-xss.js
 * 实验目标：搭建自包含 HTTP 服务，依次演示并验证：
 *   1. CORS 精确白名单 + OPTIONS 预检（拒绝任意来源反射）
 *   2. CSRF 防护（Origin 校验 + 同步器 CSRF Token + timingSafeEqual）
 *   3. XSS 防护（HTML 实体转义 + CSP / 安全响应头）
 *
 * 运行：node 03-web-services/06-web-security/01-cors-csrf-xss.js
 */

'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

// 踩坑点：千万不要把 req.headers.origin 原样反射并带上 Allow-Credentials: true！
// 必须使用精确匹配的允许列表（Set）。
const ALLOWED_ORIGINS = new Set(['https://app.example.com']);

// 模拟服务端 Session -> CSRF Token 映射表
const csrfStore = new Map();

function constantTimeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// XSS 基础 HTML 转义：& < > " ' 五个字符一个都不能漏！
// （如果漏掉引号，攻击者就能在 HTML 属性上下文里逃逸出来注入事件处理器）
function escapeHtml(raw) {
  return String(raw)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff'); // 禁止浏览器 MIME 嗅探
  res.setHeader('X-Frame-Options', 'DENY'); // 防点击劫持（Clickjacking）
  // CSP 限制脚本只能来自同源，彻底禁止内联 <script> 执行
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; object-src 'none'");
}

function applyCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    // Vary: Origin 告诉 CDN/代理缓存按不同 Origin 区分响应，防止缓存串号
    res.setHeader('Vary', 'Origin');
    return true;
  }
  return false;
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    setSecurityHeaders(res);
    const originAllowed = applyCorsHeaders(req, res);
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    const { pathname, searchParams } = parsedUrl;

    // 1. CORS 预检请求（OPTIONS）
    if (req.method === 'OPTIONS') {
      if (!originAllowed) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'CORS_ORIGIN_DENIED' }));
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
      res.setHeader('Access-Control-Max-Age', '600');
      res.writeHead(204);
      return res.end();
    }

    // 2. 获取 CSRF Token（模拟用户登录后的会话初始化）
    if (req.method === 'GET' && pathname === '/csrf-token') {
      const sid = crypto.randomBytes(16).toString('hex');
      const csrfToken = crypto.randomBytes(24).toString('base64url');
      csrfStore.set(sid, csrfToken);

      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `SID=${sid}; HttpOnly; SameSite=Lax; Path=/`,
      });
      return res.end(JSON.stringify({ csrfToken }));
    }

    // 3. 受 CORS + CSRF 保护的转账接口
    if (req.method === 'POST' && pathname === '/api/transfer') {
      const origin = req.headers.origin;
      // 防线 A：状态变更接口检查 Origin 是否在白名单内
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'CSRF_ORIGIN_BLOCKED' }));
      }

      // 防线 B：校验 Session 绑定的 CSRF Token
      const cookies = parseCookies(req.headers.cookie);
      const expectedToken = csrfStore.get(cookies.SID);
      const headerToken = req.headers['x-csrf-token'];
      if (!expectedToken || !constantTimeEquals(headerToken, expectedToken)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'CSRF_TOKEN_INVALID' }));
      }

      const body = await readJson(req);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, transferred: body.amount, to: body.to }));
    }

    // 4. XSS 防护对比接口（安全转义输出）
    if (req.method === 'GET' && pathname === '/search') {
      const q = searchParams.get('q') || '';
      const safeHtml = `<p>搜索关键词：<input value="${escapeHtml(q)}" /></p>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(safeHtml);
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
}

async function main() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('=== 1. CORS 预检（白名单 vs 恶意来源）===');
    const okPreflight = await fetch(`${baseUrl}/api/transfer`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://app.example.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, X-CSRF-Token',
      },
    });
    console.log(
      '合法 Origin 预检:',
      okPreflight.status,
      '| ACAO:',
      okPreflight.headers.get('access-control-allow-origin'),
      '| Vary:',
      okPreflight.headers.get('vary'),
    );

    const badPreflight = await fetch(`${baseUrl}/api/transfer`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.attacker.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    console.log(
      '恶意 Origin 预检:',
      badPreflight.status,
      '| ACAO:',
      badPreflight.headers.get('access-control-allow-origin'),
      '(不返回放行头)',
    );

    console.log('\n=== 2. CSRF 防护演示 ===');
    const tokenRes = await fetch(`${baseUrl}/csrf-token`, {
      headers: { Origin: 'https://app.example.com' },
    });
    const { csrfToken } = await tokenRes.json();
    const sidCookie = tokenRes.headers.getSetCookie()[0].split(';')[0];

    // 模拟黑客网站跨站诱导发 POST（即使浏览器自动带了 SID Cookie）
    const evilOriginRes = await fetch(`${baseUrl}/api/transfer`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.attacker.com',
        Cookie: sidCookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: 'hacker', amount: 9999 }),
    });
    console.log('跨站恶意 Origin 请求:', evilOriginRes.status, await evilOriginRes.json());

    // 模拟无 CSRF Token 的请求（就算 Origin 伪装或缺失也被拦住）
    const missingTokenRes = await fetch(`${baseUrl}/api/transfer`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.example.com',
        Cookie: sidCookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: 'hacker', amount: 9999 }),
    });
    console.log('缺少 X-CSRF-Token 请求:', missingTokenRes.status, await missingTokenRes.json());

    // 合法前端携带匹配的 Origin + SID + X-CSRF-Token
    const legitRes = await fetch(`${baseUrl}/api/transfer`, {
      method: 'POST',
      headers: {
        Origin: 'https://app.example.com',
        Cookie: sidCookie,
        'X-CSRF-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: 'bob', amount: 50 }),
    });
    console.log('合法同源转账请求:', legitRes.status, await legitRes.json());

    console.log('\n=== 3. XSS 防护对比（转义 + CSP 安全头）===');
    const xssPayload = '"><script>alert(1)</script>';
    console.log('危险（裸拼接 HTML）:', `<p>搜索关键词：<input value="${xssPayload}" /></p>`);

    const searchRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent(xssPayload)}`);
    console.log('安全（转义后 HTML）:', await searchRes.text());
    console.log('CSP 响应头         :', searchRes.headers.get('content-security-policy'));
    console.log('nosniff 响应头     :', searchRes.headers.get('x-content-type-options'));
    console.log('X-Frame-Options    :', searchRes.headers.get('x-frame-options'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    console.log('\n服务器已安全关闭。');
  }
}

main().catch((err) => {
  console.error('实验出错:', err);
  process.exitCode = 1;
});

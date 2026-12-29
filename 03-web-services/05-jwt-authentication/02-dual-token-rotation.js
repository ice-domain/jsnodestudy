/**
 * 02-dual-token-rotation.js
 * 实验目标：搭建一个自包含 HTTP 服务器，演示“短命 Access Token + 长命 Refresh Token”
 * 以及最核心的【轮换（Rotation）+ 重放检测（Reuse Detection）+ 整族吊销】策略。
 *
 * 运行：node 03-web-services/05-jwt-authentication/02-dual-token-rotation.js
 */

'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const ACCESS_SECRET = crypto.randomBytes(32);
const ACCESS_TTL_SEC = 1; // 演示用：设成 1 秒方便观察过期和刷新（生产一般 5~15 分钟）
const REFRESH_TTL_SEC = 60 * 60; // 演示用：1 小时（生产一般 7~30 天）

// 模拟数据库里的 Refresh Token 表
// Key: SHA-256(refreshToken)（踩坑点：服务端绝不明文存 Refresh Token！）
// Value: { userId, role, familyId, used, revoked, expiresAt }
const refreshTokenStore = new Map();

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function signAccessToken(user) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      iat: nowSec,
      exp: nowSec + ACCESS_TTL_SEC,
      jti: crypto.randomUUID(),
    }),
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', ACCESS_SECRET).update(signingInput).digest('base64url');
  return `${signingInput}.${sig}`;
}

function verifyAccessToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('INVALID_TOKEN');
  const [h, p, s] = parts;
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  if (header.alg !== 'HS256') throw new Error('UNSUPPORTED_ALG');

  const expected = crypto.createHmac('sha256', ACCESS_SECRET).update(`${h}.${p}`).digest('base64url');
  const actualBuf = Buffer.from(s, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error('INVALID_SIGNATURE');
  }

  const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  if (Math.floor(Date.now() / 1000) >= payload.exp) {
    throw new Error('TOKEN_EXPIRED');
  }
  return payload;
}

// 签发新的 Refresh Token 并写入存储（存哈希，绑定 familyId）
function issueRefreshToken(user, familyId = crypto.randomUUID()) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  refreshTokenStore.set(hashToken(rawToken), {
    userId: user.id,
    role: user.role,
    familyId,
    used: false,
    revoked: false,
    expiresAt: Date.now() + REFRESH_TTL_SEC * 1000,
  });
  return rawToken;
}

// 一旦检测到重放攻击，吊销同一个 familyId 下的所有 Refresh Token！
function revokeFamily(familyId) {
  let count = 0;
  for (const record of refreshTokenStore.values()) {
    if (record.familyId === familyId && !record.revoked) {
      record.revoked = true;
      count += 1;
    }
  }
  return count;
}

function parseCookies(cookieHeader = '') {
  const map = {};
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    map[key] = decodeURIComponent(val);
  }
  return map;
}

function sendJson(res, statusCode, body, extraHeaders = {}) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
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

function setRefreshCookie(rawToken, maxAgeSec = REFRESH_TTL_SEC) {
  // Refresh Token 放在 HttpOnly + SameSite=Strict 的 Cookie 里，限制 Path 只在 /auth 下携带
  // 注：本地 HTTP 演示暂不加 Secure；生产 HTTPS 环境必须加上 Secure！
  return `refreshToken=${encodeURIComponent(rawToken)}; HttpOnly; SameSite=Strict; Path=/auth; Max-Age=${maxAgeSec}`;
}

function createAuthServer() {
  return http.createServer(async (req, res) => {
    const { method, url } = req;

    // 1. 登录：签发短命 Access Token + 长命 Refresh Token
    if (method === 'POST' && url === '/auth/login') {
      const body = await readJsonBody(req);
      if (body.username !== 'alice' || body.password !== 's3cr3t!') {
        return sendJson(res, 401, { error: 'INVALID_CREDENTIALS' });
      }
      const user = { id: 'u_alice', role: 'member' };
      const accessToken = signAccessToken(user);
      const refreshToken = issueRefreshToken(user);

      return sendJson(
        res,
        200,
        { accessToken, expiresIn: ACCESS_TTL_SEC },
        { 'Set-Cookie': setRefreshCookie(refreshToken) },
      );
    }

    // 2. 刷新：核心的双 Token 轮换 + 重放检测逻辑
    if (method === 'POST' && url === '/auth/refresh') {
      const cookies = parseCookies(req.headers.cookie);
      const incoming = cookies.refreshToken;
      if (!incoming) {
        return sendJson(res, 401, { error: 'MISSING_REFRESH_TOKEN' });
      }

      const record = refreshTokenStore.get(hashToken(incoming));
      if (!record) {
        return sendJson(res, 401, { error: 'INVALID_REFRESH_TOKEN' });
      }
      if (record.revoked) {
        return sendJson(res, 401, { error: 'TOKEN_REVOKED' });
      }
      if (Date.now() >= record.expiresAt) {
        return sendJson(res, 401, { error: 'REFRESH_TOKEN_EXPIRED' });
      }

      // 踩坑重点：为什么旧 Refresh Token 不能直接 delete，而要标记 used = true？
      // 因为只有留着记录，下次有人拿旧票来重放时，我们才能认出“被盗用了”并拉黑整条令牌族！
      if (record.used) {
        const revokedCount = revokeFamily(record.familyId);
        return sendJson(
          res,
          401,
          { error: 'TOKEN_REUSE_DETECTED', revokedInFamily: revokedCount },
          { 'Set-Cookie': setRefreshCookie('', 0) },
        );
      }

      // 正常轮换：旧票标为已使用，沿用同一个 familyId 签发全新一对 Token
      record.used = true;
      const user = { id: record.userId, role: record.role };
      const newAccessToken = signAccessToken(user);
      const newRefreshToken = issueRefreshToken(user, record.familyId);

      return sendJson(
        res,
        200,
        { accessToken: newAccessToken, expiresIn: ACCESS_TTL_SEC },
        { 'Set-Cookie': setRefreshCookie(newRefreshToken) },
      );
    }

    // 3. 退出登录：吊销该令牌族并清空浏览器 Cookie
    if (method === 'POST' && url === '/auth/logout') {
      const cookies = parseCookies(req.headers.cookie);
      const incoming = cookies.refreshToken;
      if (incoming) {
        const record = refreshTokenStore.get(hashToken(incoming));
        if (record) revokeFamily(record.familyId);
      }
      return sendJson(
        res,
        200,
        { message: 'logged out' },
        { 'Set-Cookie': setRefreshCookie('', 0) },
      );
    }

    // 4. 受保护业务接口：只认 Authorization: Bearer <AccessToken>
    if (method === 'GET' && url === '/api/profile') {
      const auth = req.headers.authorization || '';
      if (!auth.startsWith('Bearer ')) {
        return sendJson(res, 401, { error: 'MISSING_BEARER_TOKEN' });
      }
      try {
        const payload = verifyAccessToken(auth.slice(7));
        return sendJson(res, 200, { userId: payload.sub, role: payload.role, jti: payload.jti });
      } catch (err) {
        return sendJson(res, 401, { error: err.message });
      }
    }

    return sendJson(res, 404, { error: 'NOT_FOUND' });
  });
}

function extractRefreshCookie(res) {
  const list = res.headers.getSetCookie();
  for (const line of list) {
    if (line.startsWith('refreshToken=')) {
      return line.split(';')[0].slice('refreshToken='.length);
    }
  }
  return '';
}

async function runDemo() {
  const server = createAuthServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('=== Step 1: 登录获取双 Token ===');
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 's3cr3t!' }),
    });
    const loginData = await loginRes.json();
    const at1 = loginData.accessToken;
    const rt1 = extractRefreshCookie(loginRes);
    console.log('登录状态:', loginRes.status, '| AT1 TTL:', loginData.expiresIn, 's | RT1 已写入 HttpOnly Cookie');

    console.log('\n=== Step 2: 用 AT1 正常访问 /api/profile ===');
    const prof1 = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${at1}` },
    });
    console.log('响应:', prof1.status, await prof1.json());

    console.log('\n=== Step 3: 等待 1.2s 让 AT1 过期 ===');
    await delay(1200);
    const profExpired = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${at1}` },
    });
    console.log('过期后访问响应:', profExpired.status, await profExpired.json());

    console.log('\n=== Step 4: 用 RT1 轮换换取 AT2 + RT2 ===');
    const refRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `refreshToken=${rt1}` },
    });
    const refData = await refRes.json();
    const at2 = refData.accessToken;
    const rt2 = extractRefreshCookie(refRes);
    console.log('轮换状态:', refRes.status, '| 已签发全新的 AT2 与 RT2（RT1 已被标记 used=true）');

    const prof2 = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${at2}` },
    });
    console.log('用新 AT2 访问响应:', prof2.status, await prof2.json());

    console.log('\n=== Step 5: 黑客重放已经用过的 RT1！===');
    const replayRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `refreshToken=${rt1}` },
    });
    console.log('重放拦截响应:', replayRes.status, await replayRes.json());

    console.log('\n=== Step 6: 合法用户再拿 RT2 刷新也会被拒绝（整族已吊销）===');
    const rt2AfterRevoke = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `refreshToken=${rt2}` },
    });
    console.log('RT2 响应:', rt2AfterRevoke.status, await rt2AfterRevoke.json());

    console.log('\n=== Step 7: 重新登录后正常退出登录 ===');
    const reLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 's3cr3t!' }),
    });
    const rt3 = extractRefreshCookie(reLoginRes);
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { Cookie: `refreshToken=${rt3}` },
    });
    console.log('退出响应:', logoutRes.status, await logoutRes.json());
    console.log('退出后清 Cookie 头:', logoutRes.headers.getSetCookie());
    const afterLogout = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `refreshToken=${rt3}` },
    });
    console.log('退出后尝试复用 RT3:', afterLogout.status, await afterLogout.json());
  } finally {
    // 务必关闭服务器，保证脚本退出码为 0 且不挂起
    await new Promise((resolve) => server.close(resolve));
    console.log('\n服务器已安全关闭。');
  }
}

runDemo().catch((err) => {
  console.error('实验出错:', err);
  process.exitCode = 1;
});

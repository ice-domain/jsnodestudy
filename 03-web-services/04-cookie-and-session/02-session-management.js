/**
 * 实验 02：完整的 Cookie + Session 认证流程与安全防御
 *
 * 学习目标：
 * 1. 理解经典搭配：客户端 Cookie 只存随机 sessionId（SID），真实用户信息存在服务端 SessionStore。
 * 2. 用 crypto.randomBytes() 生成不可预测的 sessionId，拒绝自增 ID 或明文 role=admin。
 * 3. 演示 3 个关键安全机制：
 *    - 防篡改：客户端伪造 SID=fake_admin 会直接 401
 *    - 防会话固定（Session Fixation）：登录成功时销毁旧 SID、重新签发新 SID
 *    - 过期清理 & 退出登录双端销毁（服务端删记录 + 客户端 Max-Age=0）
 *
 * 运行：node 03-web-services/04-cookie-and-session/02-session-management.js
 */

'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

const SESSION_COOKIE_NAME = 'SID';
const SESSION_TTL_MS = 1500; // 为了快速演示过期，设成 1.5 秒；生产环境通常是几小时到几天

// 模拟用户表（实际项目密码必须用 bcrypt/scrypt 加盐哈希存储，这里用 scrypt 简单演示）
const users = new Map([
  [
    'alice',
    {
      userId: 101,
      username: 'alice',
      role: 'member',
      salt: 'demo_salt_alice',
      passwordHash: crypto.scryptSync('pass123', 'demo_salt_alice', 32).toString('hex'),
    },
  ],
]);

// ==================== 服务端 Session 存储 ====================
// 生产提醒：单机 Map 只适合学习演示！多进程/重启会丢数据，生产一般放 Redis。
class MemorySessionStore {
  constructor() {
    this.sessions = new Map();
  }

  // 生成高熵密码学随机 ID（24 字节 = 48 位十六进制字符）
  generateId() {
    return crypto.randomBytes(24).toString('hex');
  }

  create(data, ttlMs = SESSION_TTL_MS) {
    const sid = this.generateId();
    this.sessions.set(sid, {
      ...data,
      createdAt: Date.now(),
      expiresAt: Date.now() + ttlMs,
    });
    return sid;
  }

  get(sid) {
    if (!sid) return null;
    const record = this.sessions.get(sid);
    if (!record) return null;
    if (record.expiresAt <= Date.now()) {
      this.sessions.delete(sid); // 惰性清理过期 Session
      return null;
    }
    return record;
  }

  destroy(sid) {
    if (sid) this.sessions.delete(sid);
  }
}

// ==================== 辅助函数 ====================
function parseCookies(cookieHeader = '') {
  const map = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    map[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return map;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function verifyPassword(password, user) {
  const actual = crypto.scryptSync(password, user.salt, 32);
  const expected = Buffer.from(user.passwordHash, 'hex');
  // 使用 timingSafeEqual 防止时间侧信道攻击
  return crypto.timingSafeEqual(actual, expected);
}

// ==================== 认证服务器 ====================
function createAuthServer(store) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const cookies = parseCookies(req.headers.cookie);
    const currentSid = cookies[SESSION_COOKIE_NAME];

    // 1. 模拟游客访问，先分配一个“未登录的匿名 Session”（用来演示会话固定防御）
    if (req.method === 'GET' && url.pathname === '/visit') {
      const guestSid = store.create({ role: 'guest' });
      return sendJson(
        res,
        200,
        { msg: '已为游客分配匿名 Session', sidPreview: guestSid.slice(0, 8) + '...' },
        {
          'Set-Cookie': `${SESSION_COOKIE_NAME}=${guestSid}; Path=/; HttpOnly; SameSite=Lax`,
        }
      );
    }

    // 2. 登录接口
    if (req.method === 'POST' && url.pathname === '/login') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        return sendJson(res, 400, { error: '无效 JSON' });
      }

      const user = users.get(body.username);
      if (!user || !verifyPassword(String(body.password ?? ''), user)) {
        return sendJson(res, 401, { error: '用户名或密码错误' });
      }

      // 安全重点（防 Session Fixation 会话固定攻击）：
      // 登录成功后必须销毁旧的 SID，再重新生成全新的 SID！
      if (currentSid) {
        store.destroy(currentSid);
      }
      const newSid = store.create({
        userId: user.userId,
        username: user.username,
        role: user.role,
      });

      return sendJson(
        res,
        200,
        { msg: '登录成功（已轮换全新 Session ID）', username: user.username },
        {
          'Set-Cookie': `${SESSION_COOKIE_NAME}=${newSid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=60`,
        }
      );
    }

    // 3. 受保护的个人信息接口
    if (req.method === 'GET' && url.pathname === '/profile') {
      const session = store.get(currentSid);
      if (!session || !session.userId) {
        return sendJson(res, 401, { error: '未登录或 Session 已失效' });
      }
      return sendJson(res, 200, {
        msg: '鉴权通过',
        profile: { userId: session.userId, username: session.username, role: session.role },
      });
    }

    // 4. 退出登录：双端销毁！
    if (req.method === 'POST' && url.pathname === '/logout') {
      store.destroy(currentSid); // 第一端：销毁服务端记录（防止被窃取的 SID 继续有效）
      return sendJson(
        res,
        200,
        { msg: '已退出登录（服务端与客户端已双清理）' },
        {
          'Set-Cookie': `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`, // 第二端：清客户端 Cookie
        }
      );
    }

    sendJson(res, 404, { error: 'Not Found' });
  });
}

function extractSid(res) {
  const cookieHeader = res.headers.getSetCookie()[0] ?? '';
  const match = cookieHeader.match(/^SID=([^;]*)/);
  return match ? match[1] : '';
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// ==================== 主流程 ====================
async function runDemo() {
  const store = new MemorySessionStore();
  const server = createAuthServer(store);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('=== 1. 未登录与伪造 Cookie 测试 ===');
    const unauthRes = await fetch(`${baseUrl}/profile`);
    console.log(`未登录访问 /profile -> ${unauthRes.status}`, await unauthRes.json());

    const fakeRes = await fetch(`${baseUrl}/profile`, {
      headers: { Cookie: 'SID=fake_admin_sid; role=admin' },
    });
    console.log(`伪造 Cookie 访问 /profile -> ${fakeRes.status}`, await fakeRes.json());

    console.log('\n=== 2. 游客拿到匿名 SID，然后登录（验证防会话固定） ===');
    const visitRes = await fetch(`${baseUrl}/visit`);
    const guestSid = extractSid(visitRes);
    console.log('登录前匿名 SID:', guestSid.slice(0, 12) + '...');

    const loginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `SID=${guestSid}`,
      },
      body: JSON.stringify({ username: 'alice', password: 'pass123' }),
    });
    const loginSid = extractSid(loginRes);
    console.log('登录后全新 SID:', loginSid.slice(0, 12) + '...');
    console.log('两次 SID 是否不同（已轮换）:', guestSid !== loginSid);

    // 验证旧 SID 已经被销毁，黑客拿着旧 SID 根本进不去
    const oldSidRes = await fetch(`${baseUrl}/profile`, {
      headers: { Cookie: `SID=${guestSid}` },
    });
    console.log(`用旧 SID 访问 /profile -> ${oldSidRes.status} (已成功作废)`);

    // 正常使用新 SID 访问
    const profileRes = await fetch(`${baseUrl}/profile`, {
      headers: { Cookie: `SID=${loginSid}` },
    });
    console.log(`用新 SID 访问 /profile -> ${profileRes.status}`, await profileRes.json());

    console.log('\n=== 3. 退出登录双端清理 ===');
    const logoutRes = await fetch(`${baseUrl}/logout`, {
      method: 'POST',
      headers: { Cookie: `SID=${loginSid}` },
    });
    console.log('退出响应头 Set-Cookie:', logoutRes.headers.getSetCookie()[0]);
    const reuseRes = await fetch(`${baseUrl}/profile`, {
      headers: { Cookie: `SID=${loginSid}` },
    });
    console.log(`退出后再拿旧 SID 重放攻击 -> ${reuseRes.status} (服务端已销毁，防重放成功)`);

    console.log('\n=== 4. Session 过期演示 ===');
    const reloginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'pass123' }),
    });
    const tempSid = extractSid(reloginRes);
    console.log(`重新登录拿到 SID，等待 ${(SESSION_TTL_MS + 100) / 1000}s 让服务端 TTL 过期...`);
    await delay(SESSION_TTL_MS + 100);
    const expiredRes = await fetch(`${baseUrl}/profile`, {
      headers: { Cookie: `SID=${tempSid}` },
    });
    console.log(`过期后访问 /profile -> ${expiredRes.status}`, await expiredRes.json());
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    console.log('\n服务器已安全关闭。');
  }
}

runDemo().catch((err) => {
  console.error('实验失败:', err);
  process.exitCode = 1;
});

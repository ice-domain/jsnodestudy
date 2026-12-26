/**
 * 实验 01：Cookie 的工作原理与核心安全属性演示
 *
 * 学习目标：
 * 1. 理解 HTTP 无状态，服务端通过 Set-Cookie 下发，客户端通过 Cookie 头回传。
 * 2. 亲手模拟一个迷你浏览器 Cookie Jar，直观验证：
 *    - HttpOnly：JS (document.cookie) 读不到，但 HTTP 请求仍会自动携带（防 XSS 窃取）
 *    - Path：只有匹配路径前缀时才会发送
 *    - Max-Age：控制生命周期，Max-Age=0 等价于“通知浏览器删除 Cookie”
 *    - SameSite=Lax：跨站 POST 不携带（防 CSRF）
 * 3. 踩坑提示：Node 的 fetch 不会自动保存 Cookie，且读取多条 Set-Cookie 要用 getSetCookie()！
 *
 * 运行：node 03-web-services/04-cookie-and-session/01-cookie-attributes.js
 */

'use strict';

const http = require('node:http');

// ==================== 迷你浏览器 Cookie Jar ====================
class MiniCookieJar {
  constructor() {
    this.store = new Map(); // key -> { name, value, path, httpOnly, sameSite, secure, expiresAt }
  }

  // 解析一条 Set-Cookie 响应头并存入“浏览器”
  saveFromHeader(setCookieStr) {
    const parts = setCookieStr.split(';').map((s) => s.trim());
    const [nameValue, ...attrs] = parts;
    const eqIdx = nameValue.indexOf('=');
    const name = nameValue.slice(0, eqIdx);
    const value = nameValue.slice(eqIdx + 1);

    const entry = {
      name,
      value,
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax',
      expiresAt: null, // null 表示会话 Cookie（关浏览器失效）
    };

    for (const attr of attrs) {
      const [k, v] = attr.split('=').map((s) => s.trim());
      const lower = k.toLowerCase();
      if (lower === 'httponly') entry.httpOnly = true;
      else if (lower === 'secure') entry.secure = true;
      else if (lower === 'path' && v) entry.path = v;
      else if (lower === 'samesite' && v) entry.sameSite = v;
      else if (lower === 'max-age' && v !== undefined) {
        entry.expiresAt = Date.now() + Number(v) * 1000;
      }
    }

    // Max-Age <= 0：立即删除
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(name);
      return;
    }
    this.store.set(name, entry);
  }

  // 踩坑备忘：必须使用 headers.getSetCookie() 获取数组，不要对 get('set-cookie') 按逗号 split
  saveFromResponse(res) {
    const headers = res.headers.getSetCookie();
    for (const h of headers) this.saveFromHeader(h);
  }

  // 模拟浏览器发送请求时自动挑选符合条件的 Cookie
  getCookieHeader({ pathname = '/', method = 'GET', isCrossSite = false, isHttps = false } = {}) {
    const now = Date.now();
    const pairs = [];

    for (const [name, entry] of this.store) {
      if (entry.expiresAt !== null && entry.expiresAt <= now) {
        this.store.delete(name);
        continue;
      }
      if (!pathname.startsWith(entry.path)) continue;
      if (entry.secure && !isHttps) continue;

      // 模拟 SameSite 规则
      if (isCrossSite) {
        if (entry.sameSite === 'Strict') continue;
        if (entry.sameSite === 'Lax' && method !== 'GET') continue;
      }

      pairs.push(`${name}=${entry.value}`);
    }

    return pairs.join('; ');
  }

  // 模拟前端 JavaScript 读取 document.cookie（HttpOnly 的绝对不能暴露！）
  readDocumentCookie() {
    const visible = [];
    for (const entry of this.store.values()) {
      if (!entry.httpOnly) visible.push(`${entry.name}=${entry.value}`);
    }
    return visible.join('; ');
  }
}

// 解析请求头里的 Cookie 字符串 -> 对象
function parseCookies(cookieHeader = '') {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = val;
  }
  return result;
}

// ==================== 服务端 ====================
function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (url.pathname === '/set-cookies') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': [
          // 主题偏好：允许前端 JS 读取，活 60 秒
          'theme=dark; Path=/; Max-Age=60; SameSite=Lax',
          // 认证令牌：加上 HttpOnly，防 XSS 偷走！
          'auth_token=secret_demo_token; Path=/; HttpOnly; SameSite=Lax; Max-Age=60',
          // 管理员专属：限定 Path=/admin，访问普通页面时不会白白带上
          'admin_flag=yes; Path=/admin; HttpOnly; SameSite=Strict',
          // 短命演示 Cookie：1 秒后过期
          'flash_tip=hello; Path=/; Max-Age=1',
        ],
      });
      return res.end(JSON.stringify({ ok: true, msg: '已下发 4 条演示 Cookie' }));
    }

    if (url.pathname === '/logout-theme') {
      // 通知浏览器删除 theme Cookie 的标准方式：Max-Age=0
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': 'theme=; Path=/; Max-Age=0',
      });
      return res.end(JSON.stringify({ ok: true, msg: '已通过 Max-Age=0 删除 theme Cookie' }));
    }

    const received = parseCookies(req.headers.cookie);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ path: url.pathname, method: req.method, receivedCookies: received }));
  });
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// ==================== 主流程 ====================
async function runDemo() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const jar = new MiniCookieJar();

  try {
    console.log('=== 1. 服务端下发多种属性的 Set-Cookie ===');
    const initRes = await fetch(`${baseUrl}/set-cookies`);
    jar.saveFromResponse(initRes);
    console.log('收到的 Set-Cookie 条数:', initRes.headers.getSetCookie().length);

    console.log('\n=== 2. HttpOnly 效果：模拟前端 JS 读取 document.cookie ===');
    console.log('document.cookie 可见内容:', jar.readDocumentCookie());
    console.log('  （可以看到 auth_token 和 admin_flag 因为 HttpOnly 被隐藏了，XSS 偷不走！）');

    console.log('\n=== 3. Path 效果：访问 /home vs /admin/dashboard ===');
    const homeRes = await fetch(`${baseUrl}/home`, {
      headers: { Cookie: jar.getCookieHeader({ pathname: '/home' }) },
    });
    console.log('GET /home 服务端收到:', (await homeRes.json()).receivedCookies);

    const adminRes = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Cookie: jar.getCookieHeader({ pathname: '/admin/dashboard' }) },
    });
    console.log('GET /admin/dashboard 服务端收到:', (await adminRes.json()).receivedCookies);

    console.log('\n=== 4. SameSite=Lax 效果：模拟跨站 POST（如 CSRF 攻击） ===');
    const crossPostCookie = jar.getCookieHeader({
      pathname: '/transfer',
      method: 'POST',
      isCrossSite: true,
    });
    console.log('跨站 POST 实际携带的 Cookie:', crossPostCookie || '(空！已被 SameSite=Lax 拦截)');

    console.log('\n=== 5. Max-Age=1 过期与 Max-Age=0 删除 ===');
    await delay(1100);
    const afterExpireRes = await fetch(`${baseUrl}/home`, {
      headers: { Cookie: jar.getCookieHeader({ pathname: '/home' }) },
    });
    console.log('等待 1.1s 后 GET /home 服务端收到:', (await afterExpireRes.json()).receivedCookies);
    console.log('  （flash_tip 已自动过期消失）');

    const delRes = await fetch(`${baseUrl}/logout-theme`);
    jar.saveFromResponse(delRes);
    const afterDelRes = await fetch(`${baseUrl}/home`, {
      headers: { Cookie: jar.getCookieHeader({ pathname: '/home' }) },
    });
    console.log('执行 Max-Age=0 删除 theme 后:', (await afterDelRes.json()).receivedCookies);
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

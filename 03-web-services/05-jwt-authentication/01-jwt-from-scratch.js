/**
 * 01-jwt-from-scratch.js
 * 实验目标：仅使用 Node.js 内置 crypto 模块，从零手写 HS256 JWT 的签发与校验，
 * 并亲手复现几类经典安全攻击（明文解码、篡改提权、alg:none 绕过、伪造密钥、过期）。
 *
 * 运行：node 03-web-services/05-jwt-authentication/01-jwt-from-scratch.js
 */

'use strict';

const crypto = require('node:crypto');

// 演示用服务端密钥（真实项目一定要从环境变量读取高熵随机密钥，绝不硬编码进 Git！）
const SERVER_SECRET = crypto.randomBytes(32);

// Node 16+ 原生支持 'base64url' 编码，会自动把 + / 换成 - _ 并去掉末尾 =
// 为什么 JWT 要用 base64url？因为标准 Base64 里的 + / = 在 URL 和 HTTP Header 里有特殊含义。
function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64url');
}

function base64UrlDecodeJson(str) {
  const json = Buffer.from(str, 'base64url').toString('utf8');
  return JSON.parse(json);
}

// 计算 HMAC-SHA256 签名并返回 base64url 字符串
function computeHs256Signature(signingInput, secret) {
  return crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
}

/**
 * 签发 JWT
 * @param {object} payload 业务载荷（注意：不要放密码/敏感信息！）
 * @param {Buffer|string} secret 服务端密钥
 * @param {object} options { expiresInSec, notBeforeSec }
 */
function signJwt(payload, secret, { expiresInSec = 900, notBeforeSec = 0 } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const fullPayload = {
    ...payload,
    iat: nowSec,
    nbf: nowSec + notBeforeSec,
    exp: nowSec + expiresInSec,
    jti: crypto.randomUUID(), // 唯一令牌 ID，方便审计或黑名单追踪
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = computeHs256Signature(signingInput, secret);

  return `${signingInput}.${signature}`;
}

/**
 * 校验 JWT（安全版）
 * 踩坑点提醒：
 * 1. 绝对不能直接相信 header.alg，必须使用服务端白名单固定校验 'HS256'（防 alg: none 攻击）
 * 2. 必须用 crypto.timingSafeEqual 做常量时间比对（防时间侧信道攻击）
 * 3. timingSafeEqual 要求两个 Buffer 长度完全相等，否则会直接抛 RangeError！
 */
function verifyJwt(token, secret) {
  if (typeof token !== 'string') {
    throw new Error('INVALID_FORMAT: token 必须是字符串');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('INVALID_FORMAT: JWT 必须由三段组成');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header;
  let payload;
  try {
    header = base64UrlDecodeJson(encodedHeader);
    payload = base64UrlDecodeJson(encodedPayload);
  } catch {
    throw new Error('INVALID_ENCODING: Header 或 Payload 不是合法的 JSON');
  }

  // 安全检查 1：锁死算法白名单，彻底封死 alg: "none" 和算法混淆攻击
  if (header.alg !== 'HS256' || header.typ !== 'JWT') {
    throw new Error(`UNSUPPORTED_ALG: 不允许的算法 "${header.alg}"`);
  }

  // 安全检查 2：重新计算签名，并用常量时间比较
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = computeHs256Signature(signingInput, secret);

  const actualBuf = Buffer.from(encodedSignature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error('INVALID_SIGNATURE: 签名校验失败，令牌可能已被篡改');
  }

  // 安全检查 3：校验时间声明（nbf / exp）
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.nbf === 'number' && nowSec < payload.nbf) {
    throw new Error('TOKEN_NOT_ACTIVE: 令牌尚未生效');
  }
  if (typeof payload.exp !== 'number' || nowSec >= payload.exp) {
    throw new Error('TOKEN_EXPIRED: 令牌已过期');
  }

  return payload;
}

function runExpectFail(label, fn) {
  try {
    fn();
    console.log(`[意外通过!] ${label}`);
    process.exitCode = 1;
  } catch (err) {
    console.log(`[成功拦截] ${label} -> ${err.message}`);
  }
}

function main() {
  console.log('=== 1. 正常签发 JWT & 验证它是“明文编码”而非“加密” ===');
  const token = signJwt({ sub: 'u_1001', name: 'alice', role: 'user' }, SERVER_SECRET, {
    expiresInSec: 60,
  });
  console.log('生成的 JWT:', token);

  const [rawHeader, rawPayload] = token.split('.');
  console.log('任何人无需密钥就能解码 Header :', base64UrlDecodeJson(rawHeader));
  console.log('任何人无需密钥就能解码 Payload:', base64UrlDecodeJson(rawPayload));
  console.log('-> 教训：绝对不要往 Payload 里放密码、身份证号等敏感信息！\n');

  console.log('=== 2. 正常验签 ===');
  const verified = verifyJwt(token, SERVER_SECRET);
  console.log('[校验通过] 用户身份:', { sub: verified.sub, role: verified.role, jti: verified.jti });
  console.log();

  console.log('=== 3. 安全攻击拦截演示 ===');

  // 攻击 A：用户把 role: 'user' 改成 role: 'admin' 后直接重拼
  const tamperedPayload = base64UrlEncode(
    JSON.stringify({ ...base64UrlDecodeJson(rawPayload), role: 'admin' }),
  );
  const tamperedToken = `${rawHeader}.${tamperedPayload}.${token.split('.')[2]}`;
  runExpectFail('篡改 Payload 角色提权', () => verifyJwt(tamperedToken, SERVER_SECRET));

  // 攻击 B：经典 alg: "none" 漏洞（把算法改成 none，并去掉签名部分）
  const noneHeader = base64UrlEncode(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const adminPayload = base64UrlEncode(
    JSON.stringify({ sub: 'u_1001', role: 'admin', exp: Math.floor(Date.now() / 1000) + 600 }),
  );
  const algNoneToken = `${noneHeader}.${adminPayload}.`;
  runExpectFail('alg:none 无签名绕过', () => verifyJwt(algNoneToken, SERVER_SECRET));

  // 攻击 C：攻击者用自己的密钥伪造签名
  const forgedToken = signJwt({ sub: 'u_1001', role: 'admin' }, 'attacker-fake-secret', {
    expiresInSec: 60,
  });
  runExpectFail('错误密钥伪造签名', () => verifyJwt(forgedToken, SERVER_SECRET));

  // 攻击 D：过期令牌
  const expiredToken = signJwt({ sub: 'u_1001', role: 'user' }, SERVER_SECRET, {
    expiresInSec: -5,
  });
  runExpectFail('过期令牌访问', () => verifyJwt(expiredToken, SERVER_SECRET));

  // 攻击 E：尚未生效令牌（nbf 在未来）
  const futureToken = signJwt({ sub: 'u_1001', role: 'user' }, SERVER_SECRET, {
    expiresInSec: 60,
    notBeforeSec: 30,
  });
  runExpectFail('未生效令牌访问', () => verifyJwt(futureToken, SERVER_SECRET));
}

main();

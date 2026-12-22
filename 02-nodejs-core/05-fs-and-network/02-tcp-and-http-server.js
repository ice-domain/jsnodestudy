/**
 * 实验 2：node:net TCP Socket 分帧（解决粘包/拆包）与原生 node:http / https 服务演示
 * 运行方式：node 02-nodejs-core/05-fs-and-network/02-tcp-and-http-server.js
 */

'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

// 把 server.listen 包装成 Promise，监听 127.0.0.1:0 让操作系统自动分配空闲端口（避免端口冲突）
function listenOnRandomPort(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

function closeServer(server) {
  // 坑点提醒：Node 18.2+ 提供 closeAllConnections()，防止 HTTP Keep-Alive 空闲连接拖着进程不退出
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  return new Promise((resolve) => server.close(resolve));
}

// --- A. TCP Socket 实验：演示字节流粘包与按换行符 '\n' 分帧拆包 ---
async function demoTcpFraming() {
  console.log('\n=== A. TCP Socket 粘包与换行符分帧 ===');
  const receivedMessages = [];
  let dataEventCount = 0;

  const tcpServer = net.createServer((socket) => {
    // 每个连接维护自己的接收缓冲区，处理半包残留
    let carry = '';
    socket.on('data', (chunk) => {
      dataEventCount++;
      // 坑点提醒：TCP 是无边界字节流！客户端连写 3 次，这里可能只触发 1 次 data
      carry += chunk.toString('utf8');
      const lines = carry.split('\n');
      carry = lines.pop(); // 最后一段如果没有遇到 '\n'，说明是半包，留给下次拼接

      for (const line of lines) {
        receivedMessages.push(line);
        socket.write(`ACK:${line}\n`);
      }
    });
  });

  const port = await listenOnRandomPort(tcpServer);

  const clientReplies = [];
  await new Promise((resolve, reject) => {
    const client = net.createConnection({ host: '127.0.0.1', port }, () => {
      // 连续快速发送 3 条消息，故意测试粘包；并再故意把第 4 条拆成两次发送模拟拆包
      client.write('MSG-1\n');
      client.write('MSG-2\n');
      client.write('MSG-3\n');
      client.write('MSG-4-PART-');
      setTimeout(() => {
        client.write('END\n');
      }, 15);
    });

    let replyCarry = '';
    client.on('data', (chunk) => {
      replyCarry += chunk.toString('utf8');
      const lines = replyCarry.split('\n');
      replyCarry = lines.pop();
      for (const line of lines) {
        clientReplies.push(line);
      }
      if (clientReplies.length === 4) {
        // 收齐 4 条回复后主动关闭客户端连接
        client.end();
      }
    });

    client.on('end', resolve);
    client.on('error', reject);
  });

  await closeServer(tcpServer);

  assert.deepEqual(receivedMessages, ['MSG-1', 'MSG-2', 'MSG-3', 'MSG-4-PART-END']);
  assert.deepEqual(clientReplies, [
    'ACK:MSG-1',
    'ACK:MSG-2',
    'ACK:MSG-3',
    'ACK:MSG-4-PART-END',
  ]);
  console.log(`服务端触发 data 事件次数: ${dataEventCount}（尽管客户端 write 了 5 次）`);
  console.log('分帧后完整还原消息:', receivedMessages);
}

// 封装原生 http.request 为 Promise（发送完显式关闭连接）
function sendHttpRequest({ port, method, path, body }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {
      // 演示显式 Connection: close，避免测试客户端 Keep-Alive 连接挂起进程
      Connection: 'close',
    };
    if (payload) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = payload.length;
    }

    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers }, (res) => {
      // 坑点提醒：用 Buffer 数组收集 chunk，最后统一 concat 转 UTF-8，避免中文被分块截断乱码
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          json: JSON.parse(text),
        });
      });
    });

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// 读取 HTTP 请求体（带体积限制，防止恶意超大包打爆内存）
function readJsonBody(req, maxBytes = 1024 * 64) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Payload Too Large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, data) {
  const buf = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
  });
  res.end(buf);
}

// --- B. 原生 HTTP 服务实验（含基础路由、POST 请求体解析与异常处理） ---
async function demoHttpServer() {
  console.log('\n=== B. 原生 node:http 服务器与 HTTPS 结构对比 ===');

  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { status: 'ok', message: '服务健康运行中' });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/echo') {
      try {
        const body = await readJsonBody(req);
        sendJson(res, 200, { echoed: body, byteLength: Buffer.byteLength(JSON.stringify(body)) });
      } catch (err) {
        sendJson(res, err.statusCode || 500, { error: err.message });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not Found', path: url.pathname });
  });

  const port = await listenOnRandomPort(httpServer);

  try {
    const health = await sendHttpRequest({ port, method: 'GET', path: '/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json.status, 'ok');
    console.log('GET /health ->', health.statusCode, health.json);

    const echo = await sendHttpRequest({
      port,
      method: 'POST',
      path: '/echo',
      body: { greeting: '你好，原生 HTTP 服务器！', week: 2 },
    });
    assert.equal(echo.statusCode, 200);
    assert.equal(echo.json.echoed.greeting, '你好，原生 HTTP 服务器！');
    console.log('POST /echo ->', echo.statusCode, echo.json);

    const notFound = await sendHttpRequest({ port, method: 'GET', path: '/unknown' });
    assert.equal(notFound.statusCode, 404);
    console.log('GET /unknown ->', notFound.statusCode, notFound.json);

    // 顺手确认 node:https 接口形态：和 http.createServer 用法一致，只需额外传 TLS 证书 { key, cert }
    assert.equal(typeof https.createServer, 'function');
    console.log('HTTPS 说明：https.createServer({ key, cert }, handler) 与 http 共用完全相同的 req/res 处理逻辑。');
  } finally {
    await closeServer(httpServer);
    console.log('HTTP 服务器已优雅关闭（所有连接已释放）。');
  }
}

async function main() {
  await demoTcpFraming();
  await demoHttpServer();
}

main().catch((err) => {
  console.error('实验运行失败:', err);
  process.exitCode = 1;
});

/**
 * 实验 02：WebSocket 双向实时通信（手写最小 RFC 6455 握手与数据帧）
 *
 * 学习目标：
 * 1. 亲眼看到 WebSocket 是怎么从 HTTP 请求通过 `101 Switching Protocols` 升级而来的。
 * 2. 理解 RFC 6455 数据帧的核心规则：
 *    - opcode: 0x1 文本帧, 0x8 关闭帧
 *    - 踩坑重点：客户端发给服务端的帧必须带 4 字节 Mask 掩码异或，服务端发回来的帧不加掩码！
 * 3. 处理 TCP 字节流缓冲，避免“粘包/拆包”导致解析错乱。
 * 4. 演示双向通信 + 服务端主动推送广播 + 优雅关闭连接。
 *
 * 说明：本脚本仅使用 Node 内置模块（http/crypto/net），无任何第三方依赖。
 * 运行：node 03-web-services/03-api-design/02-websocket-realtime.js
 */

'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const net = require('node:net');

// RFC 6455 规定的固定 GUID，全世界所有 WebSocket 实现都拼这一串
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// 根据客户端的 Sec-WebSocket-Key 计算服务端响应头 Sec-WebSocket-Accept
function computeAcceptKey(clientKey) {
  return crypto
    .createHash('sha1')
    .update(clientKey + WS_GUID)
    .digest('base64');
}

/**
 * 编码一个 WebSocket 数据帧（支持 < 65536 字节 payload，演示足够用）
 * @param {string|Buffer} payload 消息内容
 * @param {{ opcode?: number, mask?: boolean }} options
 */
function encodeFrame(payload, { opcode = 0x1, mask = false } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const len = data.length;
  const headerParts = [];

  // 第 1 字节：FIN=1（完整单帧，最高位 0x80）| opcode
  const firstByte = 0x80 | opcode;
  const maskBit = mask ? 0x80 : 0x00;

  if (len < 126) {
    headerParts.push(Buffer.from([firstByte, maskBit | len]));
  } else if (len < 65536) {
    const ext = Buffer.alloc(4);
    ext[0] = firstByte;
    ext[1] = maskBit | 126;
    ext.writeUInt16BE(len, 2);
    headerParts.push(ext);
  } else {
    throw new Error('本教学演示仅支持小于 64KB 的单帧消息');
  }

  if (mask) {
    // 客户端 -> 服务端必须加随机 4 字节掩码，防止旧代理服务器缓存投毒
    const maskingKey = crypto.randomBytes(4);
    const maskedData = Buffer.alloc(len);
    for (let i = 0; i < len; i++) {
      maskedData[i] = data[i] ^ maskingKey[i % 4];
    }
    return Buffer.concat([...headerParts, maskingKey, maskedData]);
  }

  // 服务端 -> 客户端不加掩码
  return Buffer.concat([...headerParts, data]);
}

/**
 * 从累积的 TCP Buffer 中尝试解析出所有完整帧
 * 踩坑备忘：TCP 是字节流，一次 data 事件可能拿到半帧或多帧粘在一起，必须循环切帧并保留剩余字节！
 */
function createFrameParser(onFrame) {
  let buffer = Buffer.alloc(0);

  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (buffer.length >= 2) {
      const opcode = buffer[0] & 0x0f;
      const isMasked = (buffer[1] & 0x80) !== 0;
      let payloadLen = buffer[1] & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) break; // 半帧，继续等下一段数据
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        throw new Error('本教学演示不支持超长 64 位长度帧');
      }

      const maskLen = isMasked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (buffer.length < totalLen) break; // payload 还没收齐，继续等

      let payload = buffer.subarray(offset + maskLen, totalLen);
      if (isMasked) {
        const maskingKey = buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ maskingKey[i % 4];
        }
        payload = unmasked;
      }

      buffer = buffer.subarray(totalLen);
      onFrame({ opcode, isMasked, payload });
    }
  };
}

// ==================== 迷你 WebSocket 服务端 ====================
function createMiniWsServer() {
  const httpServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('请使用 WebSocket (Upgrade: websocket) 连接本服务');
  });

  const clients = new Set();

  function broadcast(text) {
    const frame = encodeFrame(text, { opcode: 0x1, mask: false });
    for (const socket of clients) {
      if (!socket.destroyed) socket.write(frame);
    }
  }

  // 核心步骤：监听 HTTP 的 'upgrade' 事件完成协议切换
  httpServer.on('upgrade', (req, socket) => {
    if (req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      return socket.destroy();
    }

    const clientKey = req.headers['sec-websocket-key'];
    const acceptKey = computeAcceptKey(clientKey);
    const clientName = new URL(req.url, 'http://127.0.0.1').searchParams.get('name') ?? '匿名';

    // 返回 101 Switching Protocols，从此这条 TCP socket 切换成 WebSocket 通道！
    const handshakeHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ].join('\r\n');
    socket.write(handshakeHeaders);

    clients.add(socket);
    console.log(`[服务端] ${clientName} 已完成 101 握手升级（当前在线: ${clients.size}）`);

    const parse = createFrameParser(({ opcode, isMasked, payload }) => {
      if (opcode === 0x8) {
        // 收到关闭帧，回一个关闭帧并释放连接
        console.log(`[服务端] 收到 ${clientName} 的关闭帧 (opcode=0x8)，回复关闭`);
        socket.write(encodeFrame(Buffer.alloc(0), { opcode: 0x8, mask: false }));
        clients.delete(socket);
        socket.end();
        return;
      }

      if (opcode === 0x1) {
        const text = payload.toString('utf8');
        console.log(`[服务端] 收到 ${clientName} 消息 (masked=${isMasked}): "${text}"`);
        broadcast(`${clientName}: ${text}`);
      }
    });

    socket.on('data', parse);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
  });

  return { httpServer, clients, broadcast };
}

// ==================== 迷你 WebSocket 客户端 ====================
function connectMiniWsClient(port, name) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const clientKey = crypto.randomBytes(16).toString('base64');
    const expectedAccept = computeAcceptKey(clientKey);
    const receivedMessages = [];
    let upgraded = false;
    let headerBuf = '';

    const parseFrames = createFrameParser(({ opcode, payload }) => {
      if (opcode === 0x1) {
        const msg = payload.toString('utf8');
        receivedMessages.push(msg);
        console.log(`  [客户端 ${name}] 收到推送: "${msg}"`);
      } else if (opcode === 0x8) {
        socket.end();
      }
    });

    socket.once('connect', () => {
      const req = [
        `GET /chat?name=${encodeURIComponent(name)} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${clientKey}`,
        'Sec-WebSocket-Version: 13',
        '\r\n',
      ].join('\r\n');
      socket.write(req);
    });

    socket.on('data', (chunk) => {
      if (upgraded) {
        return parseFrames(chunk);
      }

      headerBuf += chunk.toString('latin1');
      const sepIndex = headerBuf.indexOf('\r\n\r\n');
      if (sepIndex === -1) return;

      const headerText = headerBuf.slice(0, sepIndex);
      const restBytes = Buffer.from(headerBuf.slice(sepIndex + 4), 'latin1');

      if (!headerText.startsWith('HTTP/1.1 101') || !headerText.includes(expectedAccept)) {
        socket.destroy();
        return reject(new Error(`握手失败:\n${headerText}`));
      }

      upgraded = true;
      if (restBytes.length > 0) parseFrames(restBytes);

      resolve({
        receivedMessages,
        send(text) {
          // 协议铁律：客户端发送必须 mask: true
          socket.write(encodeFrame(text, { opcode: 0x1, mask: true }));
        },
        close() {
          return new Promise((done) => {
            if (socket.destroyed) return done();
            socket.once('close', done);
            socket.write(encodeFrame(Buffer.alloc(0), { opcode: 0x8, mask: true }));
          });
        },
      });
    });

    socket.once('error', reject);
  });
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// ==================== 主流程 ====================
async function runDemo() {
  const { httpServer, broadcast } = createMiniWsServer();
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();

  try {
    console.log(`=== WebSocket 双向实时通信演示 (127.0.0.1:${port}) ===`);

    const alice = await connectMiniWsClient(port, 'Alice');
    const bob = await connectMiniWsClient(port, 'Bob');

    // 1. Alice 发消息 -> 服务端解码后广播给 Alice & Bob
    alice.send('大家好，我是 Alice！');
    await delay(50);

    // 2. 服务端主动推送消息（普通 HTTP 做不到的事！）
    console.log('[服务端] 主动推送系统公告（客户端并未发请求）...');
    broadcast('[系统通知] 今晚 22:00 进行例行维护');
    await delay(50);

    // 3. Bob 回复
    bob.send('收到！');
    await delay(50);

    // 4. 优雅关闭握手
    await Promise.all([alice.close(), bob.close()]);

    console.log(
      `\n通信核验：Alice 收到 ${alice.receivedMessages.length} 条，Bob 收到 ${bob.receivedMessages.length} 条。`
    );
  } finally {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
    console.log('WebSocket 服务已安全关闭。');
  }
}

runDemo().catch((err) => {
  console.error('实验失败:', err);
  process.exitCode = 1;
});

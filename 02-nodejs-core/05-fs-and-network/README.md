# 05 核心模块 `fs` 与 `net` / `http`：文件读写、TCP Socket 与原生 HTTP/HTTPS 服务

> 学习日期：2026-12-22（第 2 周 - 第 6 次课）

## 我的疑问

前面学完 `EventEmitter`、`Buffer` 和 `Stream` 后，终于能碰“真正干活”的 I/O 模块了！但刚翻文档我就冒出好几个困惑：
1. `fs` 模块里同一个操作几乎都有三种写法：**同步（`readFileSync`）、异步回调（`readFile`）、Promise（`fs/promises`）**，我写代码到底该用哪个？而且处理大文件时，为什么还要特地切到 `createReadStream`？
2. 平时听后端前辈讲 TCP “**粘包 / 拆包**”感觉好玄乎，用 `node:net` 写聊天/发消息时，我客户端明明调了 3 次 `socket.write('hello')`，服务端为啥可能一次收到 `'hellohellohello'`，或者把一条消息截成两半？
3. 用原生 `node:http` 写 `POST` 接口时，为什么不像 Express 那样直接有 `req.body`？还得自己监听 `'data'` 和 `'end'`？
4. 教程里总说 `http` 服务关闭时要调 `server.close()`，可我之前试过有时候关了之后 Node 进程还是**卡着不退出**，必须按 `Ctrl+C`，这又是为啥？另外 `https` 服务器跟 `http` 到底差在哪儿？

## 我的理解

1. **`fs` 的四种常见姿势与适用边界**
   - **同步 API（`*Sync`）**：会直接卡住整个 JS 主线程（阻塞 Event Loop）。**只适合**进程启动阶段读配置文件、建目录等一次性操作；**绝对不要**写在 HTTP 请求处理函数里，不然一个大文件读取就能把全站请求拖死。
   - **回调 API（`fs.readFile`）**：不阻塞主线程，把 I/O 交给 libuv 线程池，但多层嵌套容易写成回调地狱，现在一般只在兼容老代码或极简场景用。
   - **Promise API（`node:fs/promises`）**：现代 Node.js 首选，配合 `async / await` 读起来像同步代码一样清爽，同时保持非阻塞并发。
   - **流式 API（`createReadStream` / `createWriteStream`）**：适合大文件拷贝、日志分析、文件上传下载。它配合上一课学的 `pipeline` 一块一块搬运，内存占用稳定在很低的水平，不会像 `readFile` 那样一把把整个文件塞进内存导致 OOM。
   - 小技巧：拼接路径永远用 `path.join` / `path.resolve`，别手写 `'/'`；写关键文件时先写临时文件再 `rename`（近似原子替换），防止写到一半崩了留下一份残破文件。

2. **为什么 TCP 会“粘包 / 拆包”，怎么解决？**
   - 记住一句话：**TCP 是面向字节流（Stream）的协议，不是面向消息（Message）的协议**。操作系统内核只管把字节按顺序送过去，至于这堆字节本来分成几次 `write`、哪几个字节算“一条完整消息”，TCP 一点都不关心。
   - 因此，应用层必须自己定义**消息边界（Framing）**，最常见有两种：
     - **分隔符协议**：比如每条消息末尾加换行符 `\n`（NDJSON / Redis RESP 文本行都是类似思路）。接收端维护一个 `buffer` 缓存，按 `\n` 切出完整行，最后一段没看到 `\n` 的半包留到下次继续拼。
     - **长度前缀协议**：包头固定 4 字节写明包体长度，读够指定字节数再切包（适合二进制数据）。

3. **原生 `node:http` 的本质与 `req` / `res` 流模型**
   - `http.Server` 其实就是**在 `net.Server`（TCP）之上加了一层 HTTP 报文解析器**。
   - 回调里的 `(req, res)` 其实就是前面学过的流：`req` 是 **`Readable` 流**（请求头先到，请求体可能分多块慢慢流过来，所以没有现成 `req.body`），`res` 是 **`Writable` 流**（写状态码、响应头，最后 `res.end()` 结束响应）。
   - 解析 `POST` JSON 请求体时必须做三件事：按 `Buffer` 数组收集 chunks（别直接字符串 `+=`，防止多字节中文被截断乱码！）、限制最大体积（防恶意超大包打爆内存，超限返回 `413`）、用 `try / catch` 包住 `JSON.parse`（格式错误返回 `400`）。

4. **为什么 `server.close()` 后进程不退出，以及 `https` 的关系**
   - HTTP/1.1 默认开启 **Keep-Alive 长连接**。`server.close()` 的语义是“不再接收新连接，等现有连接自然关闭后再退出”。如果客户端还在复用连接发呆，进程就会一直挂着！
   - 解决方案：客户端及时 `agent.destroy()` 或发完加 `Connection: close`；服务端优雅退出时，配合 Node 18.2+ 提供的 `server.closeAllConnections()`（或记录活跃 socket 列表手动 `destroy()`），才能干脆退出。
   - **`https` 模块**的用法和 `http` 几乎一模一样，只是多传入一份 TLS 证书和私钥（`{ key, cert }`），在 TCP 和 HTTP 之间插了一层 TLS 加密握手。生产环境里通常由 Nginx / Caddy 等反向代理终止 HTTPS，再通过内网 HTTP 转发给 Node.js 服务。

## 代码实验

本次编写了两个纯 Node 内置模块、可独立运行并自动清理资源/退出的实验脚本：
- [01-fs-sync-async-stream.js](./01-fs-sync-async-stream.js)：在系统临时目录（`os.tmpdir()`）中自动创建隔离目录并在结束时彻底删除；对比同步读写、`fs/promises` 异步并发读写、`ENOENT` 错误处理、先写临时文件再 `rename` 的安全写入，以及用 `createReadStream + createWriteStream + pipeline` 流式复制较大文件并用 SHA-256 校验字节完全一致。
- [02-tcp-and-http-server.js](./02-tcp-and-http-server.js)：全部监听 `127.0.0.1` 随机空闲端口（`port: 0`），绝不冲突。前半部分用 `node:net` 复现 TCP 连续 `write` 粘包现象并手写换行符 `\n` 拆包器；后半部分用 `node:http` 搭建支持 `GET /health`、`POST /echo`（含 UTF-8 Buffer 拼接、体积限制与 JSON 异常处理）和 `404` 的原生服务，同时验证 `node:https` 配置接口形态，最后干净关闭所有连接与服务器退出。

运行命令：

```bash
node 02-nodejs-core/05-fs-and-network/01-fs-sync-async-stream.js
node 02-nodejs-core/05-fs-and-network/02-tcp-and-http-server.js
```

## 踩坑

1. **在 `req.on('data')` 里直接写 `let body = ''; body += chunk;`**：遇到多字节 UTF-8 字符（比如中文、Emoji）恰好被拆在两个 TCP 包边界时，单个 `chunk.toString()` 会把半个汉字解码成乱码 ``！正确做法是 `const chunks = []; chunks.push(chunk);`，等到 `'end'` 时统一 `Buffer.concat(chunks).toString('utf8')`。
2. **TCP 实验里以为“客户端 write 几次，服务端 `'data'` 就触发几次”**：在本地回环上连续快速 `write` 3 条消息，服务端往往只触发 1 次 `'data'` 并把 3 条粘在一起。必须设计消息边界（如 `\n` 或长度前缀），绝不能假设数据包一一对应。
3. **测试完 HTTP 服务调用 `server.close()` 后进程卡住不退出**：原因是 Keep-Alive 连接还开着。实验脚本里通过 `Connection: close` / `server.closeAllConnections()` 显式释放连接，才让脚本利落退出。
4. **`fs` 流式实验忘清理临时文件**：使用 `fs.mkdtemp` 放到 `os.tmpdir()` 并放在 `try ... finally` 里 `rmSync(..., { recursive: true, force: true })`，保证即使中途断言失败也不会弄脏仓库或磁盘。

## 小结

这节课把 Node.js 最核心的 I/O 能力串起来了：文件操作按场景选 `*Sync`（仅启动）、`fs/promises`（常规异步）和 `Stream + pipeline`（大文件）；网络层则看清了 TCP 只是无边界字节流（必须自己做分帧），而 `http` / `https` 是在其上叠加协议解析（与 TLS 加密）后暴露出可读的 `req` 和可写的 `res` 流，并且要注意 Keep-Alive 与 UTF-8 分块拼接这些实战细节。

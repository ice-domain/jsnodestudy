# 04 核心模块 `stream`：四大流类型、流式管道与背压（Backpressure）机制

> 学习日期：2026-12-17（第 2 周 - 第 5 次课）

## 我的疑问

之前刚接触文件读写和 HTTP 时，我总觉得用 `fs.readFile` 一把读完多省事呀，为啥大家一提到大文件传输、日志处理和服务端性能就必提 `Stream`（流）？刚看 `node:stream` 文档时我有几个问题怎么都绕不明白：
1. `Readable`、`Writable`、`Duplex`、`Transform` 这四种流名字长得都很像，特别是 **`Duplex` 和 `Transform` 都是“既能读又能写”**，它们到底有什么本质区别？
2. 什么是“**背压（Backpressure）**”？听起来像物理名词，在代码里它具体是怎么触发、怎么通知上游停下来的？如果我不理会背压会怎样？
3. 教程说 `Readable` 有**暂停模式（Paused）**和**流动模式（Flowing）**，什么时候会自动切换？为什么刚绑个 `'data'` 事件水龙头就自己哗哗流了？
4. 以前我见别人串联流都写 `a.pipe(b).pipe(c)`，可现在官方又强烈推荐 `stream.pipeline(...)`（或者 `node:stream/promises` 里的 `await pipeline(...)`），`pipe` 到底挖了什么坑？

## 我的理解

1. **为什么要用流，以及四种流的分工**
   - 如果把 2GB 文件用 `fs.readFile` 一次读进内存，进程瞬间就可能 OOM（内存溢出）；而**流（Stream）把数据拆成一小块一小块（chunk）的“水流”**，读一块、处理一块、写一块，内存占用永远稳定在几十 KB 的水平。
   - **四大核心流类型**：
     - **`Readable`（可读流）**：只生产数据（水龙头），比如 `fs.createReadStream`、`http.IncomingMessage`。核心方法是实现 `_read(size)` 并调用 `this.push(chunk)`（传 `null` 代表结束）。
     - **`Writable`（可写流）**：只消费数据（排水口），比如 `fs.createWriteStream`、`http.ServerResponse`。核心方法是实现 `_write(chunk, encoding, callback)`，写完后必须调 `callback()` 告知可以接收下一块。
     - **`Duplex`（双工流）**：**读通道和写通道各自独立**、互不干涉的双向流，典型代表是 `net.Socket`（TCP 既能往远端发包，也能从远端收包，收到的数据和发出去的数据没有必然转换关系）。需要同时实现 `_read()` 和 `_write()`。
     - **`Transform`（转换流）**：特殊的 `Duplex`——**写入端的数据经过加工计算后，直接变成读取端的输出**（一根“滤芯水管”），比如 `zlib.createGzip` 压缩流、日志脱敏/格式化流。只需实现 `_transform(chunk, encoding, callback)`（可选 `_flush` 做收尾）。

2. **可读流的两种模式：流动（Flowing）vs 暂停（Paused）**
   - **Paused 模式**（默认）：数据先积攒在内部缓冲区，必须显式调用 `readable.read()` 才会取出一块，或者监听 `'readable'` 事件手动拉取。
   - **Flowing 模式**：只要绑定了 `'data'` 事件、调用了 `resume()` 或接上 `.pipe()`，水流就会自动源源不断往外推送，不需要手动 `read()`。如果下游来不及处理，可以调用 `pause()` 暂时切回暂停模式。

3. **背压（Backpressure）到底是怎么回事？**
   - 想象一个常见灾难：**上游读本地 SSD 速度 500MB/s，下游写慢速网络只有 5MB/s**。如果不加节制地狂调 `writable.write(chunk)`，来不及发出去的数据全都会**堆在 `Writable` 的内部缓冲队列里**，最终把内存撑爆。
   - Node.js 用两个核心信号完成“水库泄洪协调”：
     1. 每个流内部都有一个水位线 **`highWaterMark`**（字节流默认 `16KB`，对象模式 `objectMode: true` 默认 `16` 个对象）。
     2. 当调用 `const ok = writable.write(chunk)` 时，如果内部队列已达到或超过 `highWaterMark`，`write()` 会返回 **`false`**（注意：返回 `false` 不代表写入失败，数据还是收下了，而是在**亮红灯警告上游：“我满啦，别再推了！”**）。
     3. 上游收到 `false` 后应立即调用 `readable.pause()` 暂停读取；等下游慢悠悠消化完积压数据、水位降下来之后，会自动触发 **`'drain'`（排干）事件**，上游收到 `'drain'` 再 `readable.resume()` 恢复供水。

4. **为什么生产环境用 `pipeline` 替代链式 `.pipe()`**
   - `.pipe()` 虽然自动帮我们处理了 `pause / resume / drain` 背压协调，但它有两个致命坑：**第一，错误不会自动向下传播**（必须给管道里的每一个流单独挂 `.on('error')`）；**第二，中间某个流出错或提前关闭时，其他流不会自动销毁（destroy）**，极易造成文件描述符或 Socket 泄漏。
   - **`stream.pipeline(source, transform, dest)`**（配合 `node:stream/promises` 还能直接 `await`）会在任意一环出错或结束时**自动清理并销毁所有流**，并把错误统一抛给外层 `try/catch`。

## 代码实验

本次编写了两个纯内存、自包含的实验脚本（不依赖外部文件或持久化服务）：
- [01-stream-types-and-transform.js](./01-stream-types-and-transform.js)：分别手写自定义 `Readable`（数据生成器）、`Transform`（日志解析与手机号脱敏转换流，带 `objectMode`）、`Duplex`（双向独立收发信道演示）和 `Writable`（慢速批量收集器），并用 `node:stream/promises` 的 `pipeline` 串联全流程并验证输出。
- [02-backpressure-and-pipeline.js](./02-backpressure-and-pipeline.js)：正面对比“无视 `write()` 返回 `false` 疯狂写入导致缓冲区暴涨” vs “严格遵守 `false -> pause -> drain` 背压协调让缓冲区保持低水位”的量化数据差异；最后演示 `pipeline` 在中间环节抛错时自动销毁上下游流的能力。

运行命令：

```bash
node 02-nodejs-core/04-stream-module/01-stream-types-and-transform.js
node 02-nodejs-core/04-stream-module/02-backpressure-and-pipeline.js
```

## 踩坑

1. **以为 `writable.write(chunk)` 返回 `false` 表示这次数据丢了，于是把这一块又重传了一遍**：其实 `write()` 返回 `false` 时，当前这块 `chunk` **已经被塞进内部队列了**，千万不能重传！正确的理解是“这次收下了，但请从下一块开始暂停，等 `'drain'` 事件来了再继续”。
2. **自定义 `Writable` / `Transform` 时忘记调用 `callback()`**：在 `_write` 或 `_transform` 里处理完一块数据后，如果某个 `if` 分支漏掉了 `callback()`，整个流就会永远卡死在那里，既不继续消费也不触发 `'finish'`。
3. **写 `a.pipe(b).pipe(c)` 只在末尾写了一个 `.on('error', ...)`**：结果 `a` 或 `b` 抛错时根本不会传到 `c`，进程直接因为未捕获的 `'error'` 事件崩溃。日常写管道务必直接用 `pipeline`（或 `stream/promises` 的 `await pipeline(...)`）。

## 小结

`Stream` 让 Node.js 能够用极小的恒定内存处理海量数据；四大流各有边界（尤其是区分独立双通道 `Duplex` 与加工转换 `Transform`），而 `highWaterMark` + `write() 返回 false` + `'drain'` 构成的**背压机制**以及统一清理资源的 **`pipeline`**，则是写出稳健服务端 I/O 管道的关键所在。

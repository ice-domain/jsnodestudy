# 06 并发与多任务：`child_process`、`cluster` 多进程与 `worker_threads` 多线程

> 学习日期：2026-12-22（第 2 周 - 第 6 次课）

## 我的疑问

大家都说“Node.js 是单线程的”，可我电脑明明有好几个 CPU 核心！之前一直听前辈讲多进程、集群、工作线程，看完官方文档目录我彻底晕了：
1. `child_process` 里一下冒出 `exec`、`execFile`、`spawn`、`fork` 四个函数，它们都能启动子进程，**我到底啥时候用哪个？**
2. 同样是“多干点活”，**`cluster`（集群多进程）和 `worker_threads`（工作线程）**到底有啥区别？是不是有了 `worker_threads` 就不需要 `cluster` 了？
3. 如果我的 HTTP 服务里不小心写了个超慢的 CPU 密集型计算（比如算一大堆质数、同步加密、大图处理），会怎样？搬到 `worker_threads` 里真的能不卡主线程吗？
4. 多线程还能共享内存（`SharedArrayBuffer`），那为什么不能像普通变量一样直接 `++`，非得用什么 `Atomics`？

## 我的理解

1. **先分清两类“忙”：I/O 密集型 vs CPU 密集型**
   - Node.js 主线程是单线程 Event Loop：它最擅长**高并发 I/O**（读写文件、数据库、网络请求，都丢给系统异步/线程池，主线程不干等）。
   - 一旦遇到 **CPU 密集型**任务（死循环计算、复杂压缩、大量同步序列化），JS 主线程会被死死占住，连 `setTimeout` 和其他用户的 HTTP 请求都得排队干瞪眼！这时才需要真正用上多核能力。

2. **`child_process` 四兄弟的分工**
   - **`exec(cmd)`**：会先启动一个 Shell（如 `/bin/sh`）执行命令，把所有输出缓存进内存（默认 `maxBuffer` 有限制）。**坑很大**：如果把用户输入直接拼进命令字符串，会有严重的**命令注入风险**！
   - **`execFile(file, args)`**：同样缓冲输出，但**不经过 Shell**、参数用数组传，既更安全又更省开销，执行小输出外部命令首选它。
   - **`spawn(file, args)`**：不缓冲全部输出，而是返回 **`stdout` / `stderr` 流**，适合输出很大（几百 MB）或长期运行的子进程。
   - **`fork(modulePath)`**：专门用来启动 **Node.js 子进程**，最大亮点是自带一条现成的 **IPC 双向消息通道**（`child.send()` / `process.on('message')`），父子进程可以直接发对象通信。

3. **`cluster` 多进程 vs `worker_threads` 多线程**
   - **`cluster`（多进程负载均衡）**：本质上就是主进程（Primary）用 `fork` 派生多个 Worker 进程，**共享监听同一个端口**，把进来的 HTTP/TCP 连接分发给不同进程处理。每个进程拥有独立的 V8 实例和内存，**一个进程崩了不会拖垮别的进程**，最适合让 Web 服务吃满多核并提升容错（生产里 PM2 的 cluster 模式就是干这个的）。
   - **`worker_threads`（同进程多线程）**：在**同一个进程**里开出多个独立 V8 Isolate 线程，启动开销比进程轻得多，还能通过 **`SharedArrayBuffer` 共享同一块底层内存**（配合 `Atomics` 保证原子操作，避免数据竞争），最适合把**重度 CPU 计算**从主线程剥离出去，保住 Event Loop 响应速度。

4. **为什么 `SharedArrayBuffer` 非要用 `Atomics`？**
   - 两个线程同时做 `view[0] = view[0] + 1` 时，CPU 实际上分成“读 → 加 1 → 写回”三步。如果两个线程交错读到了同一个旧值，其中一个 `+1` 就会悄悄丢失（**竞态条件 / Race Condition**）。
   - `Atomics.add(view, 0, 1)` 把这三步变成硬件级不可分割的原子操作，保证并发累加一个都不丢。

## 代码实验

本次编写了两个完全自包含、可独立运行并自动回收子进程/工作线程的实验脚本：
- [01-child-process-and-cluster.js](./01-child-process-and-cluster.js)：
  - 上半场依次演示 `execFile`（安全传参执行子命令）、`spawn`（流式收集多行输出）和 `fork`（IPC 双向通信，用子进程自身作为 worker 入口，零额外文件依赖）；
  - 下半场用 `node:cluster` 在同一脚本里区分 Primary 与 2 个 Worker，共享监听一个随机空闲端口，由主进程连续发出 10 次 HTTP 请求验证多进程负载均衡，最后优雅关闭所有 Worker。
- [02-worker-threads-cpu.js](./02-worker-threads-cpu.js)：
  - 用“统计区间内质数个数”模拟 CPU 密集型任务，对比**主线程同步硬算**（期间心跳定时器被严重阻塞、最大延迟飙高）vs **2 个 `worker_threads` 并行分片计算**（结果严格一致，主线程心跳定时器依然顺滑响应）；
  - 额外演示 `SharedArrayBuffer` + `Atomics.add` 多线程安全原子计数。

运行命令：

```bash
node 02-nodejs-core/06-concurrency-and-workers/01-child-process-and-cluster.js
node 02-nodejs-core/06-concurrency-and-workers/02-worker-threads-cpu.js
```

## 踩坑

1. **用 `exec` 拼接用户输入参数**：哪怕只是想传个文件名，如果带了 `; rm -rf ...` 或引号就会出大事。传参给外部程序务必优先用 `execFile` 或 `spawn` 的数组参数形式（默认不走 Shell）。
2. **`cluster` 实验里忘了在请求结束后关闭 Worker**：虽然主进程收到了全部响应，但后台还有两个子进程在监听端口，脚本会一直挂着不退出。实验里显式 `worker.kill()` 并等待 `'exit'` 事件，确保退出前零孤儿进程。
3. **以为“开了 Worker 就一定比单线程快很多”**：创建线程/进程、序列化消息（Structured Clone）本身都有开销！如果是 1ms 就能算完的小任务，扔给 Worker 反而比主线程直接算更慢；只有**真正耗时几十毫秒以上的 CPU 任务**，才值得拆给 `worker_threads`。
4. **用 `node:cluster` 监听随机端口 `0` 时误以为每个 Worker 会各占不同端口**：Node.js 的 `cluster` 默认由主进程托管共享监听句柄，所以多个 Worker 调用 `server.listen(0, '127.0.0.1')` 时实际上会共享同一个操作系统分配的端口，主进程在第一次 `'listening'` 事件就能拿到共享端口。

## 小结

到此为止，第二阶段 `02-nodejs-core` 全部通关！Node.js 不是“不能用多核”，而是把不同职责拆分得很清楚：**I/O 靠异步 Event Loop + Stream，`child_process` 调外部命令或隔离进程，`cluster` 让 Web 服务多进程吃满多核并容错，`worker_threads`（加 `SharedArrayBuffer` / `Atomics`）专门啃 CPU 密集型硬骨头**。

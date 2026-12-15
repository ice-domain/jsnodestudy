# 01 架构探秘与事件循环：Node.js 体系结构与六大阶段

> 学习日期：2026-12-15（第 2 周 - 第 4 次课）

## 我的疑问

第 1 周学浏览器和 JS 基础的 Event Loop 时，我已经知道 JS 是单线程执行栈加微任务/宏任务队列，但正式进入 Node.js 阶段后，脑子里一下子冒出好几个更底层的疑问：
1. 经常听说 Node.js 是“基于 V8 引擎、靠 libuv 实现非阻塞 I/O”，那 **V8、libuv、Core C++ Bindings** 和我们平时 `require('node:fs')` 出来的 JS 模块之间，到底是怎么配合干活的？
2. 大家都说 Node.js 是“单线程”的，那为什么它能同时读写好几个文件、处理大量网络请求却不会卡死？它到底有没有用到多线程？
3. Node.js 底层 `libuv` 事件循环的六个阶段（**Timers → Pending Callbacks → Idle/Prepare → Poll → Check → Close Callbacks**）各自在干什么？我们日常写的 `setTimeout`、`fs.readFile`、`setImmediate`、`socket.destroy()` 分别落在哪个阶段？
4. `process.nextTick` 和 `Promise.then` 微任务又是在六大阶段的什么时候“插队”执行的？

## 我的理解

1. **Node.js 的三层体系结构**
   - **应用/标准库层（JavaScript）**：我们写业务代码直接调用的 `fs`、`http`、`events`、`crypto` 等内置 JS 模块。
   - **桥接层（Node.js C++ Bindings）**：JS 代码本身没法直接操作操作系统文件描述符或网卡，需要通过 C++ 胶水层把 JS 调用翻译给底层 C/C++ 库，并把底层结果再封装回 JS 对象或回调函数（像 `process.versions` 就是通过绑定把底层库版本暴露出来的）。
   - **底层运行时与引擎层（C / C++）**：
     - **V8**：负责编译并执行 JS 代码、管理调用栈、堆内存以及垃圾回收（GC）；
     - **libuv**：跨平台异步 I/O 的“总调度官”，封装了事件循环（Event Loop）、操作系统异步通知接口，以及一个工作线程池；
     - **其他核心 C 库**：比如 HTTP 解析器 `llhttp`、加密库 `OpenSSL`、压缩库 `zlib`、异步 DNS 解析 `c-ares` 等。

2. **“JS 主线程单线程” vs “libuv 线程池异步”**
   - **JS 代码永远只在一个主线程上跑**（不额外开 `worker_threads` 的前提下），所以 CPU 密集型死循环依然会卡死整个服务。
   - **为什么异步 I/O 不卡主线程？其实分两条路**：
     - **网络 Socket I/O（TCP/UDP/HTTP）**：直接交给操作系统的多路复用机制（Linux `epoll`、macOS `kqueue`、Windows `IOCP`），由内核监听连接状态变化，**几乎不占线程池**，所以一台 Node 服务器能轻松扛住大量并发连接。
     - **磁盘文件 I/O 与部分耗时 C++ 操作**：因为各操作系统对磁盘文件的异步接口很不统一，而且像 `crypto.pbkdf2`、`zlib` 压缩、`dns.lookup` 本身是阻塞型计算/系统调用，libuv 会把它们丢给内置的**线程池（默认 4 个线程，可通过环境变量 `UV_THREADPOOL_SIZE` 调整）**去后台执行，算完再把回调扔回主线程的 Event Loop。

3. **libuv Event Loop 的六大阶段**
   每次事件循环（tick）都会按固定顺序走过六个阶段，每个阶段维护自己待执行的回调队列：
   1. **Timers（定时器阶段）**：检查并执行已经到期的 `setTimeout()` 和 `setInterval()` 回调。
   2. **Pending Callbacks（待定回调阶段）**：执行上一轮循环中被延迟到本轮的某些系统级操作回调（例如 TCP 连接报错 `ECONNREFUSED` 时的部分系统错误回调）。
   3. **Idle, Prepare（空闲/准备阶段）**：仅供 libuv 内部调度做准备工作，日常业务代码基本不直接接触。
   4. **Poll（轮询阶段，最核心的站点）**：
      - 先计算应该阻塞等待多久，然后处理当前已经就绪的 I/O 回调（如 `fs.readFile` 读完、TCP `data` 到达）；
      - 如果 Poll 队列空了：若此时有 `setImmediate()` 在排队，它会立刻结束 Poll 奔向 Check 阶段；如果没有 `setImmediate()`，它会等待新 I/O 事件直到下一个定时器快到期为止。
   5. **Check（检查阶段）**：专门执行 `setImmediate()` 注册的回调。
   6. **Close Callbacks（关闭回调阶段）**：如果一个句柄被突然关闭（例如 `socket.destroy()` 触发 `'close'` 事件，或 `server.close(cb)`），关闭回调就会在这里执行；接着进入下一轮 Timers。

4. **微任务（`process.nextTick` 与 `Promise.then`）什么时候执行？**
   - 它们都不属于 libuv 的六个阶段，而是分别属于 Node.js 的 `nextTick` 队列和 V8 的微任务队列。
   - 从 Node 11+ 开始（包括我现在用的 Node v26），**每执行完当前队列里的一个宏任务回调，都会立刻依次清空 `process.nextTick` 队列和微任务队列**，然后再继续下一个回调或切入下一个阶段。

## 代码实验

本次写了两个独立可运行的实验脚本：
- [01-architecture-probe.js](./01-architecture-probe.js)：探测当前 Node.js 进程里的底层组件版本（V8、libuv、OpenSSL、llhttp 等），并通过同时发起 6 个 `crypto.pbkdf2` 任务实测耗时台阶，亲眼验证 libuv 默认 4 线程工作池（`UV_THREADPOOL_SIZE = 4`）的并发排队现象。
- [02-libuv-six-phases.js](./02-libuv-six-phases.js)：用本地临时 TCP Server（`port: 0` 自动分配，跑完自动关闭）与 `fs.readFile` 构建真实异步 I/O，串起 **Poll → Check (`setImmediate`) → Close (`socket.on('close')`) → 下一轮 Timers (`setTimeout`)** 的完整阶段流转，并观察回调之间 `process.nextTick` 和 `Promise.then` 的插队顺序。

运行命令：

```bash
node 02-nodejs-core/01-architecture-and-eventloop/01-architecture-probe.js
node 02-nodejs-core/01-architecture-and-eventloop/02-libuv-six-phases.js
```

## 踩坑

1. **以为“Node.js 异步全是单线程魔法，根本没有线程”**：刚开始以为既然 JS 是单线程，那 Node 里就没有线程概念。实测 `crypto.pbkdf2` 并发 6 次后才发现，第 5、6 个任务的耗时几乎翻倍，正是因为 libuv 后台默默用了默认 4 个工作线程，一次最多并行跑 4 个！
2. **混淆 `dns.lookup` 和 `dns.resolve`**：刚看资料才知道，`dns.lookup` 底层调用的是系统的 `getaddrinfo`（阻塞 API），所以它要占用 libuv 线程池，高并发域名解析如果慢了甚至会拖累 `fs.readFile`；而 `dns.resolve*` 直接走 `c-ares` 发 UDP 网络包，走的是非阻塞网络 I/O。
3. **以为 `setTimeout(fn, 0)` 在所有地方都比 `setImmediate` 快**：在脚本顶层写这两个，谁先跑受启动时间片影响不一定；但只要进入了 Poll 阶段的 I/O 回调内部，紧接着就是 Check 阶段，所以 `setImmediate` 必定先于下一轮 Timers 阶段的 `setTimeout(..., 0)`。
4. **把 `process.nextTick` 当成“下一轮事件循环才执行”**：它的名字极具误导性！`nextTick` 根本不是下一轮 Event Loop，而是“当前操作一结束、进入下一阶段之前立刻插队跑完”，递归调用会直接把事件循环饿死在当前阶段。

## 小结

理解 Node.js 不能只盯着 JS 语法，把“V8 跑 JS + C++ Bindings 做桥梁 + libuv 管六大阶段和 4 线程工作池”这张图立起来以后，很多原本死记硬背的现象都通了：网络 I/O 靠系统多路复用撑并发，文件与加密靠线程池兜底，而 `setTimeout`、`I/O`、`setImmediate`、`close` 则按六大阶段轮转并在回调间隙清空微任务。

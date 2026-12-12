# 05 异步进化论：回调地狱、Promise 原理与 async/await

> 学习日期：2026-12-12（第 1 周 - 第 3 次课）

## 我的疑问

JS 号称是“单线程”语言，但平时请求接口、读文件却不会把程序卡死，这背后的异步进化史让我很好奇，也攒了一堆问题：
1. 为什么早期的回调函数（Callback）写多了会变成“回调地狱”？难道只是因为缩进太深不好看吗？
2. `Promise` 到底解决了什么根本问题？网上大家都在手写符合 Promises/A+ 规范的 `MyPromise`，为什么要搞一个这么复杂的 `resolvePromise` 解析流程？
3. 现在的 `async/await` 写起来跟同步代码一模一样，它是完全推翻了 `Promise`，还是底层其实也是语法糖？为什么 `await` 能把一个函数“暂停”住，等结果回来再接着往下跑？

## 我的理解

1. **为什么会有回调地狱（Callback Hell）**
   - 缩进横向发展（“圣诞树代码”）只是表象，真正让人崩溃的是**控制反转（Inversion of Control）**和**错误处理碎片化**。
   - 把回调函数交给第三方异步函数去执行时，我们无法保证它会不会只调用一次、会不会同步就调了、或者压根忘了调；而且每层嵌套都要单独写 `if (err) return cb(err)`，根本没法像同步代码那样用一个 `try/catch` 兜底。
2. **Promise 的核心思想与 A+ 规范关键点**
   - **状态机不可逆**：每个 Promise 只有三种状态——`pending`（进行中）、`fulfilled`（已成功）、`rejected`（已失败）。一旦从 `pending` 变成另外两种状态之一，结果就永久锁定，再怎么调 `resolve`/`reject` 也不会改。
   - **链式调用与值穿透**：`.then()` 必须返回一个**全新的 Promise**，才能把原本的“横向嵌套”拉直成“纵向链式”。如果 `.then()` 里抛异常或返回了另一个 Promise，后一个 `.then()` 会等待它落定并接管状态。
   - **A+ 规范里的微任务与 `resolvePromise`**：`.then()` 注册的回调哪怕在 Promise 已经 `fulfilled` 之后才绑定，也必须**异步执行**（现代 JS 引擎放在微任务队列里），不能时而同步时而异步；如果 `.then()` 返回值 `x` 恰好又是 Promise（或带 `.then` 方法的 thenable 对象），甚至不小心返回了它自己（循环引用），`resolvePromise` 就是专门负责拆包、防止死循环和防重复调用的“安全质检员”。
   - **并发组合工具**：`Promise.all`（全成功才成功，一个失败立刻失败）、`Promise.allSettled`（等全部落定，不管成败）、`Promise.race`（谁先落定用谁，适合超时控制）、`Promise.any`（谁先成功用谁，全失败才报错）。
3. **`async/await` 与协程机制**
   - `async/await` 本质上是 **`Generator` 生成器 + 自动执行器 + `Promise`** 的语法糖（协程思想：函数可以在中途挂起让出执行权，等异步结果出来再从断点恢复）。
   - `async` 函数一定会返回一个 Promise；遇到 `await expr` 时，JS 会把 `expr` 转成 Promise，**暂停当前 `async` 函数的执行**，把 `await` 后面的代码包装成微任务回调挂到这个 Promise 上，然后立刻把主线程让给外面的同步代码。

## 代码实验

本次写了两个独立脚本来做验证：
- [01-callback-to-promise.js](./01-callback-to-promise.js)：对比回调地狱与 Promise 链式调用（错误统一捕获），演示 `Promise.all` / `allSettled` / `race` / `any` 的差异，以及用 `Generator` 手写一个简易 `runCoroutine` 自动执行器来揭秘 `async/await` 的协程暂停与恢复原理。
- [02-mini-promise-aplus.js](./02-mini-promise-aplus.js)：手写一个遵循 Promises/A+ 核心流程的 `MyPromise`，包含状态不可逆锁定、`queueMicrotask` 异步触发、`then` 链式传递与值穿透、`resolvePromise` 拆包与循环引用检测，以及 `catch` / `finally` / `MyPromise.all` 实现。

运行命令：

```bash
node 01-javascript-core/05-async-and-promises/01-callback-to-promise.js
node 01-javascript-core/05-async-and-promises/02-mini-promise-aplus.js
```

## 踩坑

1. **在 `forEach` 里写 `async/await` 发现完全不等待**：`Array.prototype.forEach` 底层只是同步循环调用回调，根本不会 `await` 回调函数返回的 Promise！需要按顺序串行执行时应该用 `for...of` + `await`，需要并发执行则用 `Promise.all(list.map(...))`。
2. **把本可并发的多个 `await` 写成了“伪串行”**：一开始习惯性写成 `const a = await fetchA(); const b = await fetchB();`，如果 `b` 不依赖 `a`，这样总耗时就是两者相加；正确姿势是先同时发起请求，再用 `await Promise.all([fetchA(), fetchB()])`。
3. **手写 Promise 时忘了异步执行和循环引用校验**：在写 `MyPromise` 时，如果同步 `resolve(1)` 后立刻同步执行 `.then()` 回调，会导致“调用顺序和原生 Promise 不一致”；如果 `.then()` 里返回了自身这个 Promise 实例而不做 `promise2 === x` 判断，就会一直 `pending` 卡死或者栈溢出。
4. **`async` 函数里 `return await` 和直接 `return` 的区别**：平时在普通函数末尾 `return promise` 和 `return await promise` 都能拿到结果，但如果包在 `try { return await riskFn(); } catch (err) { ... }` 里时，一旦漏写 `await`，Promise 直接被返回到外层，当前 `try/catch` 就抓不到它的报错了！

## 小结

从回调函数到 `Promise`，核心突破是把异步操作抽象成了状态不可逆的对象，用链式调用和统一错误冒泡拿回了控制权；而 `async/await` 则借用生成器协程的思想，让我们用同步的写法去编排 Promise。理解了 `resolvePromise` 的拆包机制和 `await` 让出执行权的本质，后面再遇到复杂的异步并发和报错排查就能一眼看穿执行顺序了。

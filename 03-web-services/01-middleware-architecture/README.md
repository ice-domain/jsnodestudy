# 01 中间件架构原理：Express 线性调用链 vs Koa 洋葱模型（Onion Model）源码解析

> 学习日期：2026-12-24（第 3 周 - 第 7 次课）

## 我的疑问

进入第三阶段 `03-web-services`，终于要开始写 Web 框架了！以前用原生 `node:http` 写路由时，鉴权、日志、解析请求体全挤在一个大回调里，写着写着就乱成一锅粥。后来听说框架都靠“中间件（Middleware）”，可我看 Express 和 Koa 的介绍又冒出一堆新疑问：
1. 同样是 `app.use(...)` 加一个 `next` 参数，**为什么大家都说 Express 是“线性调用链”，而 Koa 是“洋葱模型”？**
2. 如果我想在最外层统计一个异步接口的**总耗时**（包括里面查数据库/定时器等待的时间），为什么在 Express 里 `next()` 后面直接算时间会不准，而在 Koa 里 `await next()` 就能精准拿到？
3. Express 的错误处理中间件为什么非得写满 `(err, req, res, next)` **4 个参数**？少写一个 `next` 都不行吗？
4. Koa 的洋葱模型源码到底长啥样？听人说核心只有十几行 `compose` 函数，真的这么神奇吗？如果我不小心忘了 `await next()` 或者调了两次 `next()` 会发生什么？

## 我的理解

1. **中间件本质上就是“流水线上的加工站”**
   - 每个 HTTP 请求进来后，先经过日志、鉴权、解析参数等通用步骤，最后到达业务路由，再把响应发出去。
   - 中间件就是把这一大段逻辑拆成一个个小函数，通过 `next()` 把控制权交给下一个函数。

2. **Express 的“线性调用链”（回调驱动）**
   - Express 诞生比较早（ES6 `async/await` 还没普及），它的中间件签名是 `(req, res, next)`。
   - 调用 `next()` 只是**同步地**把下一个中间件推入调用栈并立刻启动，**并不会等下游异步操作完成**。
   - 所以当下游里有 `setTimeout` 或查数据库（异步）时，上一层的 `next()` 早就提前返回了！想统计真正总耗时，只能去监听响应对象的 `res.on('finish')` 事件。
   - **4 参数错误处理机制**：Express 内部通过函数的 `fn.length === 4`（形参个数）来区分“普通中间件”和“错误处理中间件”。一旦某个中间件调用 `next(err)` 或同步 `throw err`，Express 会跳过后面所有普通中间件，一路把错误往后冒泡，直到找到第一个 4 参数中间件兜底。

3. **Koa 的“洋葱模型”（Promise + `async/await` 驱动）**
   - Koa 的核心 `compose(middlewares)` 真的只有十几行！关键在于：`dispatch(i)` 返回的是一个 `Promise`，而传给中间件的 `next` 就是 `() => dispatch(i + 1)`。
   - 因为 `next()` 返回 Promise，所以中间件可以写 `await next()`：
     - **`await next()` 之前**：请求从洋葱外层往里走（预处理：记开始时间、鉴权、初始化上下文）。
     - **`await next()` 之后**：等内层所有**异步逻辑**全部完成、Promise 逐层 resolve 后，再从洋葱里层往外退（后处理：算总耗时、写日志、统一改写响应头）。
   - 而且因为是 Promise 链，外层只要套一个普通的 `try { await next(); } catch (err) { ... }`，就能稳稳接住内层任何异步中间件抛出的错误！

4. **一句话对比**
   - **Express**：像工厂单向传送带（线性执行），大而全、自带路由和各种便利方法，异步后处理需要靠事件（如 `res.on('finish')`），错误靠 `next(err)` + 4 参数函数传递。
   - **Koa**：像剥洋葱再层层包回去（双向回溯），极致精简，靠 `async/await` 原生控制异步流程和 `try/catch` 统一捕获错误。

## 代码实验

本次编写了两个不依赖任何第三方包、完全自包含的迷你框架实现：
- [01-express-linear-chain.js](./01-express-linear-chain.js)：
  - 手写迷你 `MiniExpress`（支持 `app.use`、`fn.length === 4` 错误中间件识别、同步 `throw` 捕获与 `next(err)` 跳过普通中间件）；
  - 启动本地随机端口 `node:http` 服务，连续发送 4 个真实 HTTP 请求（正常异步路由、未授权短路拦截、异步 `next(err)` 报错、同步 `throw` 报错）；
  - 直观对比在 `next()` 后直接计时（错误拿到 ~1ms）vs `res.on('finish')` 计时（拿到真实 ~50ms）。
- [02-koa-onion-model.js](./02-koa-onion-model.js)：
  - 手写迷你 `MiniKoa` 和核心 `compose(middlewares)`（包含防重复调用 `next()` 检查）；
  - 依次演示：标准洋葱模型进出顺序与精准异步耗时统计、外层 `try/catch` 捕获内层异步错误、**忘记 `await next()` 导致的断链坑**、**重复调用两次 `next()` 触发的保护报错**。

运行命令：

```bash
node 03-web-services/01-middleware-architecture/01-express-linear-chain.js
node 03-web-services/01-middleware-architecture/02-koa-onion-model.js
```

## 踩坑

1. **在 Express 里把计时写在 `next()` 下一行**：因为 `next()` 不等待下游异步完成，打印出来的耗时永远是 `0~1ms`，完全被假象骗了。正确做法是监听 `res.on('finish')`（或者改用 Koa 风格的 `await next()`）。
2. **Express 错误中间件少写 `next` 参数**：写成 `(err, req, res) => {}` 时 `fn.length` 是 `3`，框架会把它当成普通中间件！遇到 `next(err)` 时反而会被直接跳过，导致错误兜底失效。
3. **Koa 中间件里调用 `next()` 却忘了写 `await` 或 `return`**：下游异步操作还在跑，外层 Promise 就已经提前结束了，洋葱“退出来”的时机全乱，外层的 `try/catch` 也接不住内层异步报错。
4. **在同一个中间件里调用两次 `next()`**：比如鉴权完忘了 `return`，`if (ok) await next(); await next();`，如果没有 `compose` 里的 `if (i <= index)` 保护，后面所有中间件会被执行两遍，导致重复发响应、数据错乱。
5. **用原生 `http` 写实验忘了关闭服务器或连接**：测试完必须调用 `server.close()`，否则脚本会挂在后台不会自动退出。

## 小结

今天亲手写了一遍迷你 Express 和 Koa 的核心调度逻辑，终于不再把中间件当“黑魔法”了！**Express 胜在直观、生态完整、靠回调与 `res.on('finish')` / 4 参数错误中间件工作；Koa 的 `compose` 则用短短十几行 Promise 递归实现了极其优雅的异步洋葱模型与 `try/catch` 错误冒泡。**

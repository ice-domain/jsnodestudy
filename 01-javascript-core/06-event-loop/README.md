# 06 运行时事件模型：Event Loop 微任务与宏任务机制

> 学习日期：2026-12-12（第 1 周 - 第 3 次课）

## 我的疑问

学完 Promise 和 `async/await` 之后，做输出顺序题还是经常蒙，尤其是把 `setTimeout`、`Promise.then`、`async/await`、`queueMicrotask` 和 Node.js 里的 `process.nextTick`、`setImmediate` 混在一起时，我满脑子问号：
1. 到底什么是“宏任务（Macrotask）”和“微任务（Microtask）”？为什么 `setTimeout(..., 0)` 明明写了 `0` 毫秒，却总是跑不过 `Promise.then`？
2. 当一个微任务执行的过程中又注册了新的微任务，Event Loop 会等下一个宏任务吗，还是当场把微任务队列“掏空”为止？
3. `async/await` 混在同步代码和 `Promise.then` 里时，到底哪一行算同步、哪一行进微任务？Node.js 的事件循环和浏览器一模一样吗？

## 我的理解

1. **Event Loop 的核心节拍：同步栈 → 清空微任务 → 下一个宏任务**
   - JavaScript 执行代码只有一个主调用栈（Call Stack），异步回调会被运行时（浏览器或 Node.js 的 libuv）分门别类放到不同的任务队列里。
   - **一次完整循环的通用口诀**：
     1. 先把当前**同步代码**全部执行完（此时 `new Promise(fn)` 的 `fn` 也是同步跑完的！）；
     2. 每次当前任务一结束，在去拿下一个宏任务之前，**必须先把整个微任务队列彻底清空**（如果在清空微任务期间又产生新的微任务，也一并接着执行完）；
     3. 从宏任务队列里取出一个到期/就绪的宏任务执行，跑完后再去清空微任务队列，如此循环往复。
2. **微任务（Microtask）与宏任务（Macrotask）常见成员**
   - **微任务**：`Promise.then / catch / finally`、`queueMicrotask(...)`、`async` 函数 `await` 之后恢复执行的后续代码（以及浏览器中的 `MutationObserver`）。在 Node.js 里还有一个优先级更高的 `process.nextTick`，会在普通微任务之前先被清空。
   - **宏任务**：整体脚本（Script）、`setTimeout` / `setInterval`、Node.js 特有的 `setImmediate`、I/O 回调（文件读写、网络请求）等。
3. **`async/await` 在事件循环里的真实位置**
   - 调用 `async` 函数时，**`await` 右侧表达式及之前的代码全都是同步执行的**！
   - 当执行到 `await expr` 时，相当于把 `expr` 转成 Promise，**把 `await` 下面的剩余函数体塞进 `.then(...)` 微任务里**，然后 `async` 函数立刻交出控制权，回到外层继续跑同步代码。
4. **浏览器 vs Node.js 的小差异（为第 2 周 Node.js 阶段热身）**
   - Node.js 的事件循环底层由 `libuv` 驱动（分为 Timers、Poll、Check 等阶段）：在主模块顶层同时写 `setTimeout(fn, 0)` 和 `setImmediate(fn)` 时，谁先执行其实**不一定**（受进程启动准备耗时影响）；但如果把它们放进 **I/O 回调**（比如 `fs.readFile` 的回调）里，此时正处于 Poll 阶段，下一步紧接着就是 Check 阶段，所以 **`setImmediate` 一定会比 `setTimeout(fn, 0)` 先执行**！

## 代码实验

本次写了两个独立脚本来做验证：
- [01-macro-and-microtasks.js](./01-macro-and-microtasks.js)：验证同步代码、`Promise` 构造器、`queueMicrotask` / `Promise.then`、`setTimeout` 的执行顺序，演示微任务嵌套“当场掏空”机制，拆解 `async/await` 遇到 `await` 时的同步/微任务切分点，并附带安全的微任务递归次数限制提示（避免微任务饥饿卡死主线程）。
- [02-node-event-loop-order.js](./02-node-event-loop-order.js)：聚焦 Node.js 运行时特性，对比 `process.nextTick` 与 `Promise.then` 的微任务优先级，并实测 `fs.readFile` I/O 回调内部 `setImmediate` 与 `setTimeout(..., 0)` 的确定性执行顺序。

运行命令：

```bash
node 01-javascript-core/06-event-loop/01-macro-and-microtasks.js
node 01-javascript-core/06-event-loop/02-node-event-loop-order.js
```

## 踩坑

1. **误以为 `new Promise(...)` 里的代码是异步的**：写判断顺序题时总把 `new Promise((resolve) => { console.log('A'); resolve(); })` 当成异步，其实传给 `Promise` 构造函数的执行器是**立刻同步执行**的，真正异步进微任务的是 `.then()` 里的回调！
2. **以为 `setTimeout(fn, 0)` 真能 `0ms` 立刻执行**：一方面定时器本身至少有最小延时开销（通常 1ms 左右），另一方面它属于宏任务（Timers 阶段），必须等当前同步脚本和所有微任务全跑完才轮得到它。
3. **微任务“饥饿”（Starvation）死循环**：因为引擎规定“微任务队列不清空就不执行下一个宏任务”，如果手滑在微任务里无限递归 `queueMicrotask`，不仅后面的 `setTimeout` 永远等不到执行，整个进程甚至会卡死！
4. **以为 `await` 后面的代码跟外面一个微任务直接插队**：如果 `await` 后面等的是一个还没 `resolve` 的慢 Promise，或者多层 `await` 嵌套，后续代码要等那个 Promise 真的落定后才进微任务；另外如果 `await` 了一个原始值（如 `await 1`），它等价于 `Promise.resolve(1).then(...)`，也需要经过一轮微任务才能恢复。

## 小结

Event Loop 的本质就是一套清晰的调度节奏：同步代码一口气跑完，顺手把微任务队列清空，再去取下一个宏任务。看清 `Promise` 执行器是同步的、`await` 是把后续逻辑拆进微任务、以及 Node.js 里 `nextTick` 和 I/O 阶段对 `setImmediate` 的影响，就能从“背口诀猜输出”变成真正看懂运行时调度。

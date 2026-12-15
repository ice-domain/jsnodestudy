# 02 核心模块 `events`：EventEmitter 发布-订阅模式与手写实现

> 学习日期：2026-12-15（第 2 周 - 第 4 次课）

## 我的疑问

翻看 Node.js 源码和示例时，几乎所有核心模块都在用 `.on('data', ...)`、`.on('close', ...)`、`.on('error', ...)`，它们背后都离不开 `node:events` 里的 `EventEmitter`。刚上手时我有这几个困惑：
1. `EventEmitter` 体现的是设计模式里的“发布-订阅模式”吗？它和直接传回调函数相比，到底解决了什么问题？
2. 看到事件驱动，我下意识以为 `emitter.emit('orderCreated', data)` 是**异步触发**的——真的是这样吗，还是说 `emit` 其实是同步执行监听器？
3. 教程总反复警告“一定要给 `EventEmitter` 绑定 `'error'` 监听器”，如果忘了监听 `'error'` 会怎样？只是不报错被吞掉，还是会让整个程序直接崩溃？
4. `once` 只触发一次在内部是怎么实现的？如果我自己手写一个 `MyEventEmitter`，在“先 `once` 再反悔 `off`”或者“监听器跑一半把自己 `off` 掉”的场景下会踩什么坑？

## 我的理解

1. **发布-订阅模式与 Node.js 的事件基石**
   - `EventEmitter` 维护了一张 `事件名 -> 监听器函数数组` 的内部映射表：订阅方通过 `on` / `once` 注册回调，发布方通过 `emit` 广播事件并传递参数，双方不用直接耦合在一起，而且一个事件可以挂多个互不干扰的订阅者（比如收到订单后，一个监听器记日志，另一个监听器发通知）。
   - Node.js 里的 `Stream`、`net.Socket`、`http.Server` 乃至全局对象 `process` 都是 `EventEmitter` 的子类或实例。

2. **反直觉但非常关键：`emit()` 是同步执行的！**
   - 调用 `emitter.emit('event', arg1, arg2)` 时，它会按监听器注册的先后顺序**同步地逐个调用**函数，全部跑完之后 `emit()` 才返回（返回值 `true` 表示有监听器被调用，`false` 表示没有）。
   - 平时觉得“事件都是异步的”，其实是因为底层 I/O（如网络收包、文件读完）本身是异步到达的，到达之后在回调里同步调用了 `emit()`。

3. **`'error'` 事件的特殊保护机制**
   - 对于普通事件名（比如 `'ping'`），如果没有任何人监听，调用 `emit('ping')` 只会安静地返回 `false`，什么都不会发生。
   - 但对 `'error'` 事件，`EventEmitter` 有特殊硬规定：**如果 `emit('error', err)` 时没有任何 `'error'` 监听器，它会直接把 `err` 作为未捕获异常 `throw` 出来**，在没有外层捕获的情况下会直接打断控制流甚至弄崩 Node.js 进程！

4. **手写 `EventEmitter` 必须注意的三个核心细节**
   - **细节一：`once` 怎么支持中途 `off` 取消？**
     - `once(event, fn)` 内部必须创建一个包装函数 `wrapper`，在 `wrapper` 里先 `off(event, wrapper)` 再调用原函数 `fn`。
     - 坑在于：如果用户在事件还没触发前调用 `emitter.off(event, fn)`，传入的是原函数 `fn`，不是内部生成的 `wrapper`！所以必须在包装函数上挂载属性 `wrapper.listener = fn`，`off` 查找时同时比对 `item === fn || item.listener === fn`。
   - **细节二：`emit` 遍历过程中有人调用 `off` 怎么办？**
     - 如果直接用 `for (let i = 0; i < list.length; i++)` 原地遍历，当第 0 个监听器（比如 `once` 包装器）把自己从数组 `splice` 掉后，原本第 1 个监听器会瞬间往前移到下标 0，下一轮 `i = 1` 就会**漏掉它**！
     - 解决办法：在 `emit` 开始执行前，先用 `list.slice()` 复制一份快照再遍历。
   - **细节三：最大监听器数量预警（默认 10）**
     - 默认情况下，同一个事件挂超过 10 个监听器时，Node.js 会发出 `MaxListenersExceededWarning` 警告，提醒开发者检查是不是在请求或循环里重复 `.on()` 却忘了 `.off()` 导致内存泄漏。

## 代码实验

本次写了两个独立脚本来验证与手写实现：
- [01-event-emitter-basics.js](./01-event-emitter-basics.js)：使用内置 `node:events` 验证 `emit` 同步性、`on / once / prependListener / off / rawListeners` 用法、用 `try/catch` 现场演示未监听 `'error'` 时直接抛错的现象，以及捕捉超过 10 个监听器触发的 `warning` 事件与清理恢复。
- [02-my-event-emitter.js](./02-my-event-emitter.js)：从零手写一个轻量 `MyEventEmitter` 类（实现 `on`、`off`、`once`、`prependListener`、`emit`、`removeAllListeners`、`listenerCount`），并用 `node:assert/strict` 自包含验证“监听器内部 `off` 自身不漏掉后续回调”、“`once` 未触发前通过原函数引用 `off` 取消成功”和“无 `'error'` 监听时抛错”等边界场景。

运行命令：

```bash
node 02-nodejs-core/02-events-module/01-event-emitter-basics.js
node 02-nodejs-core/02-events-module/02-my-event-emitter.js
```

## 踩坑

1. **用匿名箭头函数注册却想后续取消**：写 `emitter.on('data', () => ...)` 之后，想用 `emitter.off('data', () => ...)` 移除，结果根本删不掉！因为两个箭头函数是完全不同的对象引用，需要移除的回调必须把函数引用保存成具名变量。
2. **误以为在监听器里用 `async` 函数出错会被 `EventEmitter` 自动接住**：如果传给 `on('data', async () => { throw new Error(...) })` 的是个异步函数，抛出的异常会变成一个 Rejected Promise，老做法里如果不自己 `try/catch` 甚至可能触发 `unhandledRejection`；平时尽量在异步监听器内部处理异常，或了解 `captureRejections: true` 选项。
3. **看到 `MaxListenersExceededWarning` 就无脑写 `emitter.setMaxListeners(1000)`**：很多时候警告是因为在每次 HTTP 请求或重连回调里重复绑定 `.on()` 却没 `.off()`，调大上限只是掩耳盗铃，真正该做的是查清生命周期并在退出/销毁时解绑。

## 小结

`EventEmitter` 看似只是“存数组 + 遍历调用”，实际上它用同步 `emit`、`'error'` 兜底抛出、`once` 包装引用挂载以及阈值警告，撑起了 Node.js 整套事件驱动模型；亲手实现一遍之后，对 `Stream`、`HTTP` 和内存泄漏排查的底层直觉也清晰了很多。

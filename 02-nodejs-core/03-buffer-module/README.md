# 03 核心模块 `buffer`：二进制数据处理与 Slab 内存分配机制

> 学习日期：2026-12-17（第 2 周 - 第 5 次课）

## 我的疑问

以前写前端 JavaScript 时，我打交道的几乎全是字符串、数字和 JSON 对象，很少直接碰二进制字节。到了 Node.js 里，读文件、收发网络包突然到处都是 `<Buffer 48 65 6c 6c 6f>`。刚开始学的时候我满脑子问号：
1. JS 本身不是有字符串和 `Uint8Array` 吗，Node.js 为什么还要专门搞一个 `Buffer`？
2. 创建 `Buffer` 时既有 `Buffer.alloc(10)`，又有 `Buffer.allocUnsafe(10)`，名字里带个“Unsafe”到底不安全在哪里？如果它这么危险，为什么还要留着它？
3. 为什么把带中文的 `Buffer` 一块块切开再 `toString('utf8')`，偶尔会冒出 `` 这种乱码？明明原始字节一个都没少呀！
4.资料里总提到 Node.js 分配小 `Buffer` 用的是 **Slab 分配算法**（内存池），这东西和我写的业务代码有什么关系，怎么用代码亲眼看到它的存在？老教材里都说池子大小是 8KB，在现在的 Node.js 里还是这样吗？

## 我的理解

1. **为什么 Node.js 需要 `Buffer`**
   - 早期浏览器 JS 主要处理 DOM 和字符串，没有专门处理原始二进制流的类；而 Node.js 要做文件读写、TCP Socket、图片/压缩包处理，如果全转成 UTF-16 字符串，既占内存又会破坏非文本数据。
   - 后来 ES6 引入了 `TypedArray`（比如 `Uint8Array`），现代 Node.js 中的 `Buffer` 其实就是 **`Uint8Array` 的子类**（`buf instanceof Uint8Array === true`），在保留底层二进制视图能力的同时，额外挂载了 `toString('hex' | 'base64' | 'utf8')`、`write()`、`concat()` 等面向服务端开发的高频便捷方法。
   - 而且 `Buffer` 的底层内存是在 **V8 堆外（或通过 ArrayBuffer 分配器）** 申请的固定长度字节块，一旦创建，长度不能动态拉长或缩短。

2. **`Buffer.alloc` vs `Buffer.allocUnsafe`：安全性与性能的权衡**
   - **`Buffer.alloc(size)`**：向系统申请内存后，会老老实实把每一个字节都填充清零（默认 `0x00`）。绝对干净，不会泄露旧内存，但多了一步清零开销。
   - **`Buffer.allocUnsafe(size)`**：只申请（或从内存池切出一块），**不会清零**！这块内存里可能还残留着之前别的请求留下来的旧数据（甚至可能是密码、Token 等敏感片段）。
   - 它之所以还存在，是为了给“马上就会用新数据把整块字节写满”的高性能场景省掉一次清零操作。平时写业务代码，老老实实用 `Buffer.alloc` 或 `Buffer.from` 就够了。

3. **UTF-8 多字节切分乱码的真相**
   - 英文字母在 UTF-8 里只占 1 个字节，但一个中文汉字通常占 **3 个字节**（比如 `"你"` 是 `e4 bd a0`，Emoji 甚至占 4 个字节）。
   - 如果把一个 6 字节的 `"你好"` 硬生生从第 4 个字节处切成两半：前一块拿到 `e4 bd a0 e4`（最后一个字节残缺），后一块拿到 `bd a0`（开头缺字节），直接各自调用 `.toString('utf8')`，V8 解码器遇到不完整的字节序列就会输出替换字符 ``（U+FFFD）。
   - Node.js 提供了内置模块 `node:string_decoder`（`StringDecoder`）来专门兜底：它会先把末尾不完整的半个汉字字节缓存起来，等下一块字节流到了拼完整再一起吐出字符。

4. **Slab 内存池分配机制（动态大小“拼车”模型）**
   - 如果每次只申请 16 字节或 64 字节的小 `Buffer`，都要频繁向操作系统/C++ 底层要内存，分配和回收成本太高。
   - Node.js 的做法是：**提前申请一整块大内存块 `Buffer.poolSize`（叫做一个 Slab 池子；早期版本是 8KB / 8192 字节，在当前 Node.js v26.14.0 中默认是 64KB / 65536 字节）**，像“拼车”一样按需切给小 `Buffer` 使用：
     - **小对象判断标准**：如果申请大小 `< Buffer.poolSize >>> 1`（即小于池子的一半，当前环境下为 **< 32768 字节 / 32KB**），且用的是 `Buffer.allocUnsafe(n)`（注意 `Buffer.from(str)` 在底层同样会走内存池！），就会从当前 Slab 池子里切一块，这几个小 `Buffer` 会**共享同一个底层的 `buf.buffer`（`ArrayBuffer`）**，只是各自的 `buf.byteOffset` 不同。
     - **大对象判断标准**：如果申请大小 `>= Buffer.poolSize >>> 1`（当前 `>= 32768` 字节），就不走共享池了，直接单独分配一块独立的 `ArrayBuffer`（`byteOffset === 0`）。
     - **空间不够怎么切换**：当前 Slab 剩余空间不够放下这次申请时，Node.js 会把旧 Slab 放一边，新开一个 Slab 继续切（旧 Slab 剩下的零头会浪费一点，等待后面所有切出来的 `Buffer` 都被 GC 回收后，整块 Slab 才会一起释放）。

## 代码实验

本次写了两个独立脚本，直观验证 `Buffer` 基础特性与 Slab 内存池分配细节：
- [01-buffer-basics-and-encoding.js](./01-buffer-basics-and-encoding.js)：对比 `Buffer` 与 `Uint8Array` 的继承关系，演示 `alloc / allocUnsafe / from`、`utf8 / hex / base64` 编解码与字节长度计算（`Buffer.byteLength` vs `str.length`），并对比直接切分中文字符乱码与 `StringDecoder` 正确解码的效果。
- [02-buffer-slab-allocation.js](./02-buffer-slab-allocation.js)：通过检查 `buf.buffer`（底层 `ArrayBuffer` 引用）和 `buf.byteOffset`，亲眼验证小于 `Buffer.poolSize >>> 1` 的 `Buffer.allocUnsafe` 与 `Buffer.from` 如何共享同一个 Slab、`>= Buffer.poolSize >>> 1` 时如何独立分配、剩余空间不足时如何切换到新 Slab，以及为什么修改 `subarray` 切片会影响原 `Buffer`（共享内存视图）。

运行命令：

```bash
node 02-nodejs-core/03-buffer-module/01-buffer-basics-and-encoding.js
node 02-nodejs-core/03-buffer-module/02-buffer-slab-allocation.js
```

## 踩坑

1. **把 `str.length` 当成写入网络或文件的字节数**：写 HTTP 响应头 `Content-Length` 时，直接写了 `body.length`。遇到 `"你好Node"` 这种中英混排字符串，`str.length` 是 `6`，但 UTF-8 实际占 `10` 个字节，结果客户端按 `Content-Length: 6` 截断，后端半段直接丢失！算字节长度一定要用 `Buffer.byteLength(body, 'utf8')`。
2. **以为 `buf.subarray(start, end)`（或旧版 `buf.slice()`）复制了一份新内存**：其实 `subarray` 返回的只是原 `Buffer` 上的一段**内存视图（View）**，并没有拷贝数据！改了切片里的字节，原 `Buffer` 对应位置也会跟着变；真要隔离必须用 `Buffer.from(buf.subarray(...))` 或 `buf.copy(target)`。
3. **拿着超大 `Buffer` 切一个小切片一直留在全局缓存里**：因为 Slab 机制下多个小 `Buffer` 共享同一块大 `ArrayBuffer`（或切片共享整块大 `Buffer`），只要那一个小切片还被引用着，整块底层 `ArrayBuffer` 就**无法被垃圾回收**，在长连接或大包解析场景下容易引起隐蔽的内存泄漏。
4. **死背旧博客里的 `8192`（8KB）魔数**：跑实验时写了个 `assert.equal(Buffer.poolSize, 8192)` 结果当场报错！在 Node.js v26.14.0 里 `Buffer.poolSize` 已经默认调整为 `65536`（64KB），涉及内存池阈值判断时应该直接读取 `Buffer.poolSize`，不要写死数字。

## 小结

`Buffer` 补齐了 JavaScript 操控原始二进制字节的能力，而了解 **UTF-8 多字节边界** 和 **Slab 内存池** 之后，就能明白为什么不能随便拿字符串长度当字节长度、为什么要小心切片共享底层内存，以及为什么 `Stream` 读大文件时要配合 `StringDecoder` 来防乱码。

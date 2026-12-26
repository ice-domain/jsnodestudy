# 03 API 设计规范：RESTful API 最佳实践、GraphQL 基础应用、WebSocket 双向实时通信

> 学习日期：2026-12-26（第 3 周 - 第 8 次课）

## 我的疑问

前两次课搞懂了中间件和 NestJS 架构，相当于搭好了“饭店后厨”，接下来就得想清楚怎么设计给前端或手机端调用的“菜单（API）”了。查了一圈资料发现 RESTful、GraphQL、WebSocket 三个词老是一起出现，越看越迷糊：
1. **RESTful 到底是什么规范？** 我以前写接口全用 `POST /getUserList`、`POST /deleteUser`，也能跑通啊，为什么老手一看就皱眉头说“太不 RESTful 了”？
2. 听说 RESTful 的核心是“用 HTTP 动词和状态码说话”，那 **`PUT` 和 `PATCH` 有啥区别**？删掉一条数据成功了该返回 `200` 还是 `204`？
3. **GraphQL 号称能解决 REST 的“过度获取（Over-fetching）”和“获取不足（Under-fetching）”**，这俩词听着好抽象，实际场景里到底长啥样？
4. **WebSocket 和普通 HTTP 到底有啥本质区别？** 明明它握手的时候也是发了个 HTTP 请求，怎么突然就能“服务器主动给客户端推消息”了？难道中间不走 TCP 了吗？

## 我的理解

1. **RESTful API：把一切接口都抽象成“资源（名词）”+“HTTP 动作”**
   - 核心原则就三点：**URL 用复数名词表示资源**（不要写 `getBook`、`createBook` 这种动词），**用 HTTP 方法表达动作**，**用状态码表达结果**。
     - `GET /api/books`：查询列表（配合 `?author=鲁迅&page=1&limit=2` 过滤和分页）
     - `GET /api/books/1`：查询单条资源
     - `POST /api/books`：新增资源，成功返回 **`201 Created`** 并带上 `Location` 响应头
     - `PUT /api/books/1`：**全量替换**整个资源（没传的字段会被覆盖/置空）
     - `PATCH /api/books/1`：**局部更新**（只改传入的字段，如只改书名）
     - `DELETE /api/books/1`：删除资源，成功返回 **`204 No Content`**（无响应体）
   - 常用状态码要老实对应：`200` 成功、`201` 已创建、`204` 成功但无内容、`400` 参数不对、`404` 找不到资源、`409` 资源冲突（比如书名重复），**千万别不管成败都返回 `200` 再在 JSON 里写 `code: 500`**！

2. **GraphQL：只有一个入口，客户端“按需点菜”**
   - REST 在页面展示复杂关联数据时容易遇到两个尴尬：
     - **过度获取（Over-fetching）**：首页列表只要书的 `id` 和 `title`，结果 `GET /api/books` 把作者简介、出版社、库存全返回了，浪费流量。
     - **获取不足（Under-fetching）**：想顺便拿到每本书作者的详细信息，得先调 `GET /api/books`，再循环调 N 次 `GET /api/authors/:id`（俗称 **N+1 请求问题**）。
   - GraphQL 通常只暴露一个 **`POST /graphql`** 端点：客户端在请求里写明要哪些字段、要不要展开嵌套关系（如 `author { name }`），服务端按 Schema 和 Resolver 精确组装并返回，不多也不少。
   - 读数据用 **`query`**，写/改数据用 **`mutation`**。当然它也不是银弹：缓存、文件上传、防止恶意超深嵌套查询（Query Depth Attack）都比 REST 麻烦。

3. **WebSocket：先借 HTTP 敲门，再“升级”成双向长连接**
   - HTTP 是典型的“一问一答”：服务器不能主动开口。以前想做聊天室或实时通知，只能靠前端不停发轮询请求，又费流量又有延迟。
   - WebSocket 建立连接时，确实先发一个普通的 HTTP `GET` 请求，但请求头里带着：
     - `Connection: Upgrade`
     - `Upgrade: websocket`
     - `Sec-WebSocket-Key: <随机 Base64 字符串>`
   - 服务端把 `Key` 拼接上 RFC 6455 规定的固定 GUID（`258EAFA5-E914-47DA-95CA-C5AB0DC85B11`），做一次 **SHA-1 + Base64** 放进 `Sec-WebSocket-Accept`，然后返回 **`101 Switching Protocols`**！
   - 从这一刻起，**底层还是同一条 TCP Socket**，但协议切换成了轻量级的 WebSocket 数据帧（Frame），双方可以随时互发消息：
     - **重要细节**：协议规定**客户端发往服务端的帧必须做异或掩码（Masking）**，而服务端发往客户端的帧**不加掩码**。
     - 断开连接时发送关闭帧（opcode `0x8`），而不是粗暴地直接杀进程。

4. **一句话选型指南**
   - 对外公开的标准业务 API、增删改查、重度依赖 HTTP 缓存 → **RESTful**
   - 前端页面多端差异大、字段组合灵活、关联数据嵌套深 → **GraphQL**
   - 聊天室、协同编辑、实时行情、消息推送 → **WebSocket**

## 代码实验

本次不依赖任何第三方库（没装 `graphql` 或 `ws` 包），全部用 Node.js 内置模块亲手实现并跑通：
- [01-restful-and-graphql.js](./01-restful-and-graphql.js)：
  - 启动本地随机端口 `node:http` 服务，同时挂载标准 **RESTful API**（`/api/books` 增删改查、分页筛选、规范状态码、`PUT` vs `PATCH`、统一错误体）和一个手写迷你 **GraphQL 引擎**（`POST /graphql`，支持字段按需裁剪、嵌套关联解析 `author { name country }`、`mutation` 新增）；
  - 用内置 `fetch` 连续发请求，直观对比 REST 一次返回全部字段 vs GraphQL 只拿需要字段且一次请求搞定嵌套作者信息的区别；
  - 测试结束自动关闭服务，退出码 0。
- [02-websocket-realtime.js](./02-websocket-realtime.js)：
  - 使用 `node:http` + `node:crypto` + `node:net` 手写 **RFC 6455 WebSocket 服务端与客户端**（包含 `101 Switching Protocols` 握手、`Sec-WebSocket-Accept` 计算、数据帧编码/解码、客户端掩码异或、关闭帧）；
  - 模拟两个客户端（Alice、Bob）同时连接，演示双向实时聊天、群发广播、以及**服务端主动推送系统通知**，最后完成优雅关闭握手。

运行命令：

```bash
node 03-web-services/03-api-design/01-restful-and-graphql.js
node 03-web-services/03-api-design/02-websocket-realtime.js
```

## 踩坑

1. **把 RESTful 状态码乱用成全 `200`**：以前习惯 `res.end(JSON.stringify({ code: 404, msg: 'not found' }))` 但 HTTP 状态码还是 `200`，结果前端 `fetch` 里 `res.ok` 永远是 `true`，监控系统和网关也统计不到真实错误率！
2. **混淆 `PUT` 和 `PATCH`**：测试时用 `PUT` 只传 `{ title: '新书名' }`，结果差点把原来的作者字段覆盖丢了；局部更新就老老实实用 `PATCH`。
3. **GraphQL 返回 200 但里面藏着 `errors` 数组**：和 REST 不同，GraphQL 的业务/查询错误经常还是 HTTP `200` 状态码，错误信息放在响应 JSON 的 `errors` 字段里，前端不能只看 `res.ok`！
4. **手写 WebSocket 忘了给客户端帧加掩码（Mask）**：一开始服务端解析客户端发来的字节全变成乱码，查了 RFC 6455 才知道客户端发的每一帧都必须带 4 字节 `maskingKey` 并逐字节异或 `payload[i] ^ mask[i % 4]`，服务端发的帧反而不能加掩码。
5. **TCP 是字节流而不是消息流（粘包/拆包）**：在 `socket.on('data', chunk)` 里可能一次收到半个帧，也可能一次收到两个拼在一起的帧，所以必须先把收到的 Buffer 攒进缓冲区，等字节长度够了再循环切帧。

## 小结

今天把三大 API 通信范式全亲手摸了一遍：**RESTful 靠复数名词资源 + HTTP 动词/状态码做到清晰规范、易缓存；GraphQL 用单一端点让客户端按需取字段，专治多端过度获取与 N+1 请求；WebSocket 则通过 HTTP `101` 升级在同一条 TCP 上实现带掩码帧的双向实时通信。** 以后再也不用盲目跟风，看场景选对方案就行！

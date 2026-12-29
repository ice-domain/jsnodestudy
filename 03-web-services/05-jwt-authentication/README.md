# 05 安全与认证：JWT（JSON Web Token）无状态鉴权与双 Token 轮换策略

> 学习日期：2026-12-29（第 3 周 - 第 9 次课）

## 我的疑问

上一节刚学会 Cookie + Session，感觉已经挺好用了，结果一看现代前后端分离项目、微服务、App 都在用 **JWT（JSON Web Token）**。作为一个初学者，我一下子冒出好多问号：
1. **Session 好好的，为啥又要发明 JWT？** 所谓“无状态”到底省了什么，又牺牲了什么？
2. 抓包看到 JWT 就是 `xxxxx.yyyyy.zzzzz` 三段乱码，**这玩意儿是加密的吗？能不能往里面塞用户密码或身份证号？**
3. **如果服务器不存 JWT，那万一用户点“退出登录”，或者黑客偷走了 Token，我怎么让它立刻作废？**
4. 听说验证 JWT 时会有个离谱的漏洞叫 **`alg: "none"` 攻击**，还有签名比对不能用 `===`，到底是怎么回事？
5. **双 Token（Access Token + Refresh Token）** 听说还搞什么“轮换（Rotation）”和“重放检测（Reuse Detection）”，为什么要搞得这么复杂？

## 我的理解

1. **JWT 的本质：带防伪印章的明文通行证**
   - JWT 由三段用 `.` 拼接而成：`Header.Payload.Signature`
     - **Header**（头部）：声明算法和类型，比如 `{"alg":"HS256","typ":"JWT"}`，做 Base64Url 编码；
     - **Payload**（载荷）：存放声明（Claims），如 `sub`（用户 ID）、`role`、`iat`（签发时间）、`exp`（过期时间）、`jti`（唯一 ID），做 Base64Url 编码；
     - **Signature**（签名）：用服务器私藏的密钥对 `Base64Url(Header) + "." + Base64Url(Payload)` 做 HMAC-SHA256 计算得出。
   - **划重点**：**Base64Url 只是编码，不是加密！** 任何人把前两段粘贴进解码器都能看光光，所以**绝对不能在 Payload 里放密码、手机号、密钥等敏感信息**。JWT 保证的是**防篡改（Integrity）**，而不是保密性（Confidentiality）。

2. **Session vs JWT（没有谁绝对更好）**
   - **Session（有状态）**：服务端存登录态，查一次 Redis/内存就能验证，想踢人下线随时删记录就行；但在多服务、跨域、移动端场景下维护成本稍高。
   - **JWT（无状态）**：服务端不用存每张通行证，拿到 Token 算一遍签名就能信它；缺点也很致命——**签出去的 Token 在过期前没法轻易作废**。

3. **为什么必须上“双 Token + 轮换策略”？**
   - 为了同时兼顾**安全**和**体验**，业界一般拆成两张票：
     - **Access Token（短命通行证，比如 15 分钟）**：真正用来调业务接口的 JWT。就算不小心泄露，窗口期也极短。
     - **Refresh Token（长命换票凭证，比如 7 天）**：通常放进 `HttpOnly; Secure; SameSite=Strict` Cookie 里，**只在 `/auth/refresh` 接口使用**，专门用来换新的 Access Token。服务端会存它的哈希值（和所属的 `familyId`）方便吊销。
   - **Refresh Token 轮换（Rotation）+ 重放检测（Reuse Detection）**：
     - 每次拿 `RT-1` 换票成功，**立刻把 `RT-1` 标记为已使用**，同时发一对全新的 `AT-2` + `RT-2`（还是同一个 `familyId`）。
     - 如果哪天服务器发现**已经用过的 `RT-1` 又被人拿来换票了**，只有两种可能：要么黑客偷走了旧的，要么黑客先一步换走了新的、真用户拿着旧的来撞枪口。不管是哪种，**直接吊销整个 `familyId` 下的所有 Refresh Token，逼迫双方都重新登录！**

4. **验签时的 4 条安全底线**
   - **固定算法白名单**：校验时绝不能听 Header 里 `alg` 瞎指挥（否则黑客改成 `"alg": "none"` 去掉签名就绕过了）。
   - **使用 `crypto.timingSafeEqual` 比较签名**：避免普通 `===` 短路比较导致的时间侧信道攻击（Timing Attack）。
   - **必须校验 `exp`（过期时间）和 `nbf`（生效时间）**，别只验签不看时间。
   - **密钥强度要够高**（比如 `crypto.randomBytes(32)`），而且绝不能把密钥硬编码提交到 Git 仓库里。

## 代码实验

本次编写了两个完全自包含、只使用 Node.js 内置模块（`crypto`、`http`）的实验脚本：
- [01-jwt-from-scratch.js](./01-jwt-from-scratch.js)：
  - 从零手写 `base64UrlEncode / Decode`、`signJwt`、`verifyJwt`（HS256 + `crypto.timingSafeEqual`）；
  - 依次验证：Base64Url 可被直接明文解码、正常 Token 验签通过、**篡改 Payload 角色提权（`user` -> `admin`）被拦截**、**`alg: "none"` 绕过攻击被拦截**、**错误密钥验签失败**、以及**Token 过期拦截**。
- [02-dual-token-rotation.js](./02-dual-token-rotation.js)：
  - 启动本地临时端口 HTTP 服务，实现 `/auth/login`、`/auth/refresh`、`/auth/logout`、`/api/profile`；
  - 为了方便实验快速跑完，把 Access Token 有效期设为 1 秒；
  - 完整演示：登录拿双 Token → 正常访问 → 等待 Access Token 过期返回 `401 TOKEN_EXPIRED` → 用 `RT-1` 轮换拿到 `AT-2 + RT-2` → 用新 `AT-2` 访问成功 → **黑客重放旧 `RT-1` 触发 `TOKEN_REUSE_DETECTED` 并吊销整条令牌族** → 合法用户的 `RT-2` 也随之失效必须重新登录 → 以及正常退出登录吊销令牌。

运行命令：

```bash
node 03-web-services/05-jwt-authentication/01-jwt-from-scratch.js
node 03-web-services/05-jwt-authentication/02-dual-token-rotation.js
```

## 踩坑

1. **把 Base64 当加密，顺手把敏感信息塞进 Payload**：以前以为 JWT 长得像乱码就很安全，结果用 `Buffer.from(part, 'base64url').toString()` 一秒就看光了。记住：**JWT 只防改，不防看！**
2. **用 `===` 比对签名字符串 & 直接信任 `header.alg`**：手写验签时图省事用 `===`，或者按 `header.alg` 动态选算法，都是教科书级的漏洞。用 `crypto.timingSafeEqual` 前还要注意先判断两个 Buffer 长度是否一致，否则 `timingSafeEqual` 会直接抛错！
3. **只做“换新 Token”却忘了存旧 Token 状态**：一开始做轮换时以为把旧 `RT-1` 直接 `delete` 就够了，后来发现真删除了反而不知道它是“伪造的”还是“被盗重放的”。**把已用过的 Refresh Token 标记为 `used=true` 留在表里（直到过期），才能抓出重放攻击并拉黑整条令牌族！**
4. **Refresh Token 明文存数据库**：如果数据库不小心泄露，攻击者可以直接拿走所有人的 Refresh Token 换票。生产环境最好和存密码一样，**服务端只存 Refresh Token 的 SHA-256 哈希值**。

## 小结

今天亲手从零拆解并实现了一遍 JWT 和双 Token 轮换：**JWT 靠 HMAC/非对称签名保证明文载荷不可篡改，但千万别往里塞秘密、验签必须锁死算法并用常量时间比较；再用短命 Access Token 搭配带“轮换 + 重放检测”的长命 Refresh Token（放 `HttpOnly` Cookie、服务端存哈希），才算把无状态鉴权的安全闭环补齐。**

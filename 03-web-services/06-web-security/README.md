# 06 安全防御：CORS、CSRF、XSS 防护、SQL/NoSQL 注入拦截、请求限流（Rate Limiting）

> 学习日期：2026-12-29（第 3 周 - 第 9 次课）

## 我的疑问

之前写接口总想着“功能跑通就行”，结果一查 Web 安全清单，一堆缩写看得我头皮发麻：**CORS、CSRF、XSS、SQL/NoSQL 注入、Rate Limiting**。我最困惑的是：
1. **CORS 到底是“安全防御”还是“安全放行”？** 为什么本地联调一报跨域错误，网上总有人让我写 `Access-Control-Allow-Origin: *`？
2. **CSRF 和 XSS 听起来都是黑客在浏览器里搞鬼，它们到底有啥区别？**
3. 平时用 JSON 传参数、写查询语句，真的能被一句 `' OR '1'='1` 或者一个 `{"$ne": ""}` 就把登录绕过去吗？
4. **请求限流（Rate Limiting）** 最简单的“每分钟 10 次”计数器不行吗，为啥大家还要学什么**令牌桶（Token Bucket）**？

## 我的理解

1. **CORS（跨域资源共享）：浏览器同源策略的“白名单通行证”**
   - 浏览器默认遵守**同源策略（协议 + 域名 + 端口一致）**，防止恶意网站偷偷读你在银行网站上的响应数据。
   - **CORS 不是防黑客发请求的，而是服务端告诉浏览器：“这几个指定来源我信任，允许它们读我的响应。”**
   - 遇到带自定义头（如 `Authorization`）、`Content-Type: application/json` 或 `PUT/DELETE` 的非简单请求，浏览器会先发一次 **`OPTIONS` 预检请求（Preflight）** 问问权限。
   - **大坑警告**：千万别为了图省事把请求头里的 `Origin` 原样反射回去，还同时挂上 `Access-Control-Allow-Credentials: true`——这等于把 `*` 升级成“全网随便带着用户 Cookie 来读我接口”！**必须用服务端白名单精确匹配。**

2. **CSRF vs XSS：一个是“借刀杀人”，一个是“潜入内部”**
   - **XSS（跨站脚本攻击）**：黑客想办法把恶意 JS 代码（如 `<script>...</script>`）塞进你的页面里执行，**直接偷 Cookie、改页面、冒充用户操作**。
     - 防护：输出到 HTML 前**严格转义**（`& < > " '`）、绝对少用 `innerHTML`、敏感 Cookie 加 `HttpOnly`、再配上 **`Content-Security-Policy`（CSP）** 和 `X-Content-Type-Options: nosniff`。
   - **CSRF（跨站请求伪造）**：黑客**拿不到你的 Cookie**，但他诱导你在已登录状态下访问恶意网页，恶意网页自动向你的银行接口发 POST——**浏览器会傻乎乎地自动带上 Cookie**！
     - 防护：Cookie 配 **`SameSite=Lax/Strict`**、校验 **`Origin` / `Referer`** 头、以及最经典的 **CSRF Token**（服务器下发一个随机令牌，只有同源 JS 能读到并塞进请求头 `X-CSRF-Token` 带回来，黑客站读不到也就伪造不了）。

3. **SQL 注入 & NoSQL 注入：本质都是“把数据当成代码执行”**
   - **SQL 注入**：用字符串拼接 SQL（如 `WHERE user = '${u}'`），黑客输入 `' OR '1'='1` 就能把查询条件变成恒真。
     - 解法：**参数化查询（Parameterized Query / Prepared Statement）**，把 SQL 骨架和用户输入数据彻底分开传输。
   - **NoSQL 注入**：像 MongoDB 这类接口直接把 `req.body` 对象丢进 `findOne({ username, password })`，黑客把密码改成 `{"$ne": ""}`（不等于空字符串），就能直接绕过密码校验！
     - 解法：**严格校验字段类型（比如必须是 `string`）**、用 Schema 白名单（如 Zod）、拒绝或剥离带 `$` / `.` 的键名。

4. **请求限流（Rate Limiting）：防爆破、防刷、防打崩**
   - **固定窗口计数器（Fixed Window）**：实现最简单（每窗口记一次数），但有个**临界突发漏洞**——如果黑客在第 `0:59` 打满 5 次、第 `1:01` 又打满 5 次，短短 2 秒内实际放过了 **10 次**（两倍阈值）！
   - **令牌桶（Token Bucket）**：桶有最大容量（允许合理突发），按固定速率往桶里滴令牌；请求来一次拿一个，拿不到就返回 **`429 Too Many Requests`** 并带上 `Retry-After` 和 `X-RateLimit-*` 响应头，流量平滑多了。

## 代码实验

本次编写了两个只使用 Node.js 内置模块的实验脚本：
- [01-cors-csrf-xss.js](./01-cors-csrf-xss.js)：
  - 搭建本地 HTTP 服务同时验证三大浏览器侧防御：
    - **CORS**：合法来源 `https://app.example.com` 的 `OPTIONS` 预检和 `GET` 请求放行；恶意来源 `https://evil.attacker.com` 被拒绝（不返回 `Allow-Origin`）。
    - **CSRF**：无 CSRF Token 或跨站 `Origin` 的转账 `POST` 被拦截返回 `403`；携带正确 `Origin` + 匹配 `X-CSRF-Token` 的合法请求放行返回 `200`。
    - **XSS**：对比“裸拼 HTML”与 `escapeHtml` 转义输出，并检查 `Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY` 等安全响应头。
- [02-injection-and-ratelimit.js](./02-injection-and-ratelimit.js)：
  - 在内存中模拟一个迷你 SQL 引擎，亲眼演示 `' OR '1'='1` 攻破拼接查询、而参数化查询 `(sql, params)` 把它当普通字符串直接查无此人；
  - 模拟 MongoDB 风格查询对象，演示 `{"$ne": ""}` 绕过校验，以及用 `typeof === 'string'` + 禁用 `$` 键拦截；
  - 对比**固定窗口计数器（演示边界双倍突发）**与**令牌桶限流**，并起一个临时 HTTP 服务验证触发限流时返回 `429 Too Many Requests` + `Retry-After` 头。

运行命令：

```bash
node 03-web-services/06-web-security/01-cors-csrf-xss.js
node 03-web-services/06-web-security/02-injection-and-ratelimit.js
```

## 踩坑

1. **以为 CORS 拦截就能防 `curl` 或 Postman 攻击**：刚学时以为配好 CORS 黑客就打不到我的接口了，后来才明白 **CORS 只是浏览器遵守的规则**！命令行脚本根本不看 `Access-Control-Allow-Origin`，所以真正的接口权限永远要靠**服务端鉴权（Session/JWT）**。
2. **HTML 转义漏了引号**：只转义 `<` 和 `>` 时，在 `<input value="...">` 这种属性上下文里，黑客还是能用 `" onfocus="alert(1)` 逃逸出来！所以 `& < > " '` 五个字符一个都不能漏。
3. **固定窗口限流以为绝对稳**：测试边界瞬间时吓一跳，1 秒窗口刚切过去就又放进了一整批请求，实际峰值直接翻倍；以后写网关/登录限流一定要考虑滑动窗口或令牌桶。
4. **用普通 `===` 比较 CSRF Token**：和 JWT 签名一样，敏感令牌比对也要养成用 `crypto.timingSafeEqual` 的好习惯。

## 小结

今天把 Web 后端最常见的 5 道防线串成了一张网：**浏览器侧靠“白名单 CORS + 同源/Token 双防 CSRF + 输出转义与 CSP 防 XSS”；数据层靠“参数化查询 + 严格类型校验”断掉 SQL/NoSQL 注入；入口层靠“令牌桶限流 + `429 Retry-After`”守住服务可用性。安全防御没有银弹，永远是纵深防御。**

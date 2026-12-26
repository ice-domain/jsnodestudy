# 04 安全与认证：Cookie / Session 机制

> 学习日期：2026-12-26（第 3 周 - 第 8 次课）

## 我的疑问

写完 RESTful 接口和实时通信后，突然发现一个最要命的问题：**HTTP 是无状态的**，我刚调完 `/login` 登录成功，下次再调 `/profile`，服务器根本不认识我是谁！于是开始学 Cookie 和 Session，结果又冒出一堆疑问：
1. **Cookie 和 Session 到底是什么关系？** 是二选一，还是搭档？
2. 既然 Cookie 能存数据，为啥不直接往 Cookie 里写 `username=alice; role=admin`，**非要在服务器再搞个 Session**？
3. 响应头 `Set-Cookie` 后面经常跟着一长串参数：`HttpOnly`、`Secure`、`SameSite=Lax`、`Max-Age`、`Path`，**它们分别防什么攻击？**
4. **怎么在 Node.js 里“删除”一个用户的 Cookie？** 服务器又不能直接删用户电脑里的文件。
5. 听说有个攻击叫 **Session Fixation（会话固定）**，登录的时候为什么要特意把旧的 `sessionId` 换掉？

## 我的理解

1. **一句话分清 Cookie 和 Session**
   - **HTTP 无状态**：每次请求对服务器来说都是陌生人。
   - **Cookie（小纸条）**：存在**浏览器（客户端）**里的小段键值对（约 4KB 上限）。服务器通过响应头 `Set-Cookie` 发给浏览器，浏览器之后每次请求同源接口时会自动在请求头 `Cookie` 里带回来。
   - **Session（服务器端档案柜）**：真正的用户登录态数据（如 `userId`、`role`、登录时间）保存在**服务器内存 / Redis / 数据库**里。
   - **常见搭配**：浏览器 Cookie 里只放一个**毫无意义的随机身份证号（`SID=a9f3...`）**，服务器拿着这个 `SID` 去档案柜里查真正的用户信息。这样用户就算改了 Cookie 也猜不到别人的随机 ID，更没法自己改成 `role=admin`！

2. **绝对不能错过的 5 个 Cookie 属性**
   - **`HttpOnly`**：禁止前端 JS（`document.cookie`）读取该 Cookie，**防 XSS 偷 Cookie**！（注意：浏览器发 HTTP 请求时依然会自动带上它。）
   - **`Secure`**：只允许在 **HTTPS** 加密连接下传输，防中间人抓包窃听。（本地 `http://127.0.0.1` 联调时有些 HTTP 客户端不会发带 `Secure` 的 Cookie，生产环境 HTTPS 必须开。）
   - **`SameSite`**：控制跨站请求能不能带 Cookie，**防 CSRF 跨站请求伪造**。
     - `Strict`：最严，任何跨站请求都不带；
     - `Lax`（现代浏览器默认）：普通链接跳转（GET）带，跨站表单 POST/AJAX 不带；
     - `None`：跨站也带，但**必须同时配 `Secure`**。
   - **`Max-Age` / `Expires`**：决定寿命。
     - 不设就是**会话 Cookie（Session Cookie）**，关掉浏览器就消失；
     - 设 `Max-Age=3600` 是持久 Cookie，活 1 小时；
     - 设 **`Max-Age=0`** 就是通知浏览器**立刻删掉这个 Cookie**！
   - **`Path`**：限制只有请求指定路径前缀（如 `/admin`）时才带这个 Cookie。

3. **Session 的安全底线**
   - `sessionId` 必须用 **`crypto.randomBytes()`** 这种密码学安全随机数生成（至少 16~24 字节），千万别用自增 ID（`1, 2, 3`）或 `Math.random()`。
   - **防会话固定（Session Fixation）**：用户登录前可能手里已经有一个攻击者塞进去的旧 `SID`。**登录校验成功后，一定要销毁旧 `SID`、重新生成一个新的 `SID`！**
   - **退出登录要双清理**：既要 `sessionStore.delete(sid)` 删掉服务器端记录，又要给浏览器下发 `Set-Cookie: SID=; Max-Age=0` 清掉客户端小纸条。
   - **生产环境注意**：Session 不能只放单机 Node 进程的内存 `Map` 里，否则一重启全掉线、多进程/多台机器也不共享——后续第 4 周学 Redis 就是专门解决这个问题的。

## 代码实验

本次编写了两个不依赖第三方包、完全自包含的实验脚本：
- [01-cookie-attributes.js](./01-cookie-attributes.js)：
  - 模拟一个迷你浏览器 **Cookie Jar**（因为 Node 的 `fetch` 不会像浏览器一样自动管理 Cookie！），完整演示 `Set-Cookie` 下发、`Path` 路径匹配、`Max-Age` 过期失效、`HttpOnly` 拦截模拟的 `document.cookie` 读取、以及 `Max-Age=0` 删除 Cookie；
  - 额外演示 `SameSite=Lax` 在“同站 POST”和“跨站 POST”下的不同表现。
- [02-session-management.js](./02-session-management.js)：
  - 搭建完整的 **Cookie + Session 认证服务器**（`/login`、`/profile`、`/logout`）；
  - 依次验证：未登录访问 `/profile` 返回 `401`、**防篡改测试**（伪造 `SID=fake_admin` 失败）、**防会话固定攻击**（登录时自动作废旧 `SID` 并签发全新 `SID`）、正常携带新 `SID` 访问受保护接口、**Session 过期失效**、以及退出登录双清理。

运行命令：

```bash
node 03-web-services/04-cookie-and-session/01-cookie-attributes.js
node 03-web-services/04-cookie-and-session/02-session-management.js
```

## 踩坑

1. **用 Node 的 `fetch` 调登录接口后，发现下一次请求没带 Cookie**：以为是后端 `Set-Cookie` 写错了，结果查半天才知道 **`fetch` 在 Node 里不像浏览器那样自带 Cookie Jar**，必须自己读取 `res.headers.getSetCookie()` 并手动放到下次请求的 `Cookie` 头里。
2. **用 `res.headers.get('set-cookie')` 时多条 Cookie 粘成一行**：多个 `Set-Cookie` 应该使用 **`res.headers.getSetCookie()`**（返回数组），而不是自己用逗号 `split(',')`——因为 `Expires=Thu, 01 Jan 1970...` 里本身就带着逗号！
3. **退出登录只清了 Cookie 没删服务端 Session**：如果黑客之前偷到了那个 `SID`，就算用户点“退出”清了浏览器 Cookie，黑客手里那份 `SID` 还是能继续登录！必须两边一起销毁。
4. **直接往 Cookie 里放明文角色 `role=user`**：用户打开浏览器开发者工具动动手指改成 `role=admin` 就提权了！敏感状态要么放服务端 Session，要么用服务端密钥签名（下节 JWT 会继续聊）。

## 小结

今天彻底理顺了无状态 HTTP 是怎么“记住你是谁”的：**Cookie 是浏览器保管的凭证（配好 `HttpOnly`、`Secure`、`SameSite`、`Max-Age` 和 `Path` 才能防偷防冒），Session 是服务器保管的真实登录态；两者配合、用密码学随机 ID 关联并在登录时轮换新 ID、退出时双端清理，才是靠谱的经典认证方案。**

# JavaScript & Node.js 自学进度表 (Learning Progress)

> 本进度表由 [README.md](../README.md) 中的 **学习路线图 (Roadmap)** 解析生成。
>
> **学习节奏规划（共 6 周，每周二、四、六 10:06 UTC，合计 18 次课）**：
> - **第 1 周（第 1–3 次课）**：阶段一 `01-javascript-core/`（JavaScript 核心与现代特性）
> - **第 2 周（第 4–6 次课）**：阶段二 `02-nodejs-core/`（Node.js 运行时与核心机制）
> - **第 3 周（第 7–9 次课）**：阶段三 `03-web-services/`（Web 服务开发与框架进阶）
> - **第 4 周（第 10–12 次课）**：阶段四 `04-database-and-cache/`（数据持久化与缓存）
> - **第 5–6 周（第 13–18 次课）**：阶段五 `05-engineering-and-devops/`（工程化、测试与生产部署）

## 待办知识点总览

| 序号 | 阶段 | 计划课次 | 知识点目录 | 知识点内容 | 状态 | 学习日期 | 产出文件 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | 阶段一：JavaScript 核心与现代特性 | 第1周-第1次 | `01-javascript-core/01-language-foundations` | 语言基石：变量作用域、执行上下文、执行栈、内存管理与垃圾回收（V8 GC） | 已完成 | 2026-12-08 | [README.md](../01-javascript-core/01-language-foundations/README.md), [01-scope-and-context.js](../01-javascript-core/01-language-foundations/01-scope-and-context.js), [02-memory-and-gc.js](../01-javascript-core/01-language-foundations/02-memory-and-gc.js) |
| 02 | 阶段一：JavaScript 核心与现代特性 | 第1周-第1次 | `01-javascript-core/02-types-and-prototypes` | 类型与对象：原始类型与引用类型、类型转换陷阱、原型链与继承机制 | 已完成 | 2026-12-08 | [README.md](../01-javascript-core/02-types-and-prototypes/README.md), [01-types-and-coercion.js](../01-javascript-core/02-types-and-prototypes/01-types-and-coercion.js), [02-prototype-and-inheritance.js](../01-javascript-core/02-types-and-prototypes/02-prototype-and-inheritance.js) |
| 03 | 阶段一：JavaScript 核心与现代特性 | 第1周-第2次 | `01-javascript-core/03-scope-and-closure` | 闭包与作用域：词法作用域、自由变量查找、闭包实战场景与内存泄漏排查 | 已完成 | 2026-12-10 | [README.md](../01-javascript-core/03-scope-and-closure/README.md), [01-lexical-scope-and-closure.js](../01-javascript-core/03-scope-and-closure/01-lexical-scope-and-closure.js), [02-closure-memory-leak.js](../01-javascript-core/03-scope-and-closure/02-closure-memory-leak.js) |
| 04 | 阶段一：JavaScript 核心与现代特性 | 第1周-第2次 | `01-javascript-core/04-es6-plus-features` | ES6+ 进阶：Class、解构赋值、Symbol / Proxy / Reflect、迭代器与生成器（Generator） | 已完成 | 2026-12-10 | [README.md](../01-javascript-core/04-es6-plus-features/README.md), [01-class-destructuring-symbol.js](../01-javascript-core/04-es6-plus-features/01-class-destructuring-symbol.js), [02-proxy-reflect-iterator-generator.js](../01-javascript-core/04-es6-plus-features/02-proxy-reflect-iterator-generator.js) |
| 05 | 阶段一：JavaScript 核心与现代特性 | 第1周-第3次 | `01-javascript-core/05-async-and-promises` | 异步进化论：回调地狱 -> Promise 原理与 A+ 规范实现 -> async/await 协程机制 | 已完成 | 2026-12-12 | [README.md](../01-javascript-core/05-async-and-promises/README.md), [01-callback-to-promise.js](../01-javascript-core/05-async-and-promises/01-callback-to-promise.js), [02-mini-promise-aplus.js](../01-javascript-core/05-async-and-promises/02-mini-promise-aplus.js) |
| 06 | 阶段一：JavaScript 核心与现代特性 | 第1周-第3次 | `01-javascript-core/06-event-loop` | 运行时事件模型：Event Loop 微任务（Microtask）与宏任务（Macrotask）机制 | 已完成 | 2026-12-12 | [README.md](../01-javascript-core/06-event-loop/README.md), [01-macro-and-microtasks.js](../01-javascript-core/06-event-loop/01-macro-and-microtasks.js), [02-node-event-loop-order.js](../01-javascript-core/06-event-loop/02-node-event-loop-order.js) |
| 07 | 阶段二：Node.js 运行时与核心机制 | 第2周-第4次 | `02-nodejs-core/01-architecture-and-eventloop` | 架构探秘与事件循环：Node.js 体系结构（V8 + libuv + 核心 C++ Bindings）与六大阶段（Timer/Pending/Idle/Poll/Check/Close） | 已完成 | 2026-12-15 | [README.md](../02-nodejs-core/01-architecture-and-eventloop/README.md), [01-architecture-probe.js](../02-nodejs-core/01-architecture-and-eventloop/01-architecture-probe.js), [02-libuv-six-phases.js](../02-nodejs-core/01-architecture-and-eventloop/02-libuv-six-phases.js) |
| 08 | 阶段二：Node.js 运行时与核心机制 | 第2周-第4次 | `02-nodejs-core/02-events-module` | 核心模块 `events`：EventEmitter 发布-订阅模式与手写实现 | 已完成 | 2026-12-15 | [README.md](../02-nodejs-core/02-events-module/README.md), [01-event-emitter-basics.js](../02-nodejs-core/02-events-module/01-event-emitter-basics.js), [02-my-event-emitter.js](../02-nodejs-core/02-events-module/02-my-event-emitter.js) |
| 09 | 阶段二：Node.js 运行时与核心机制 | 第2周-第5次 | `02-nodejs-core/03-buffer-module` | 核心模块 `buffer`：二进制数据处理、内存分配机制（Slab 分配算法） | 已完成 | 2026-12-17 | [README.md](../02-nodejs-core/03-buffer-module/README.md), [01-buffer-basics-and-encoding.js](../02-nodejs-core/03-buffer-module/01-buffer-basics-and-encoding.js), [02-buffer-slab-allocation.js](../02-nodejs-core/03-buffer-module/02-buffer-slab-allocation.js) |
| 10 | 阶段二：Node.js 运行时与核心机制 | 第2周-第5次 | `02-nodejs-core/04-stream-module` | 核心模块 `stream`：Readable, Writable, Duplex, Transform 流式管道与背压（Backpressure）机制 | 已完成 | 2026-12-17 | [README.md](../02-nodejs-core/04-stream-module/README.md), [01-stream-types-and-transform.js](../02-nodejs-core/04-stream-module/01-stream-types-and-transform.js), [02-backpressure-and-pipeline.js](../02-nodejs-core/04-stream-module/02-backpressure-and-pipeline.js) |
| 11 | 阶段二：Node.js 运行时与核心机制 | 第2周-第6次 | `02-nodejs-core/05-fs-and-network` | 核心模块 `fs` 与 `net` / `http`：文件系统同步/异步与大文件流式读写、TCP Socket 通信与原生 HTTP/HTTPS 服务器搭建 | 已完成 | 2026-12-22 | [README.md](../02-nodejs-core/05-fs-and-network/README.md), [01-fs-sync-async-stream.js](../02-nodejs-core/05-fs-and-network/01-fs-sync-async-stream.js), [02-tcp-and-http-server.js](../02-nodejs-core/05-fs-and-network/02-tcp-and-http-server.js) |
| 12 | 阶段二：Node.js 运行时与核心机制 | 第2周-第6次 | `02-nodejs-core/06-concurrency-and-workers` | 并发与多任务：`child_process`（fork/spawn/exec）、`cluster` 多进程负载均衡、`worker_threads` 与 CPU 密集型任务优化 | 已完成 | 2026-12-22 | [README.md](../02-nodejs-core/06-concurrency-and-workers/README.md), [01-child-process-and-cluster.js](../02-nodejs-core/06-concurrency-and-workers/01-child-process-and-cluster.js), [02-worker-threads-cpu.js](../02-nodejs-core/06-concurrency-and-workers/02-worker-threads-cpu.js) |
| 13 | 阶段三：Web 服务开发与框架进阶 | 第3周-第7次 | `03-web-services/01-middleware-architecture` | 中间件架构原理：Express 线性调用链 vs Koa 洋葱模型（Onion Model）源码解析 | 未开始 | - | - |
| 14 | 阶段三：Web 服务开发与框架进阶 | 第3周-第7次 | `03-web-services/02-nestjs-architecture` | 企业级框架实践：NestJS 架构理念（IoC 控制反转、DI 依赖注入、AOP 切面编程） | 未开始 | - | - |
| 15 | 阶段三：Web 服务开发与框架进阶 | 第3周-第8次 | `03-web-services/03-api-design` | API 设计规范：RESTful API 最佳实践、GraphQL 基础应用、WebSocket 双向实时通信 | 未开始 | - | - |
| 16 | 阶段三：Web 服务开发与框架进阶 | 第3周-第8次 | `03-web-services/04-cookie-and-session` | 安全与认证：Cookie / Session 机制 | 未开始 | - | - |
| 17 | 阶段三：Web 服务开发与框架进阶 | 第3周-第9次 | `03-web-services/05-jwt-authentication` | 安全与认证：JWT（JSON Web Token）无状态鉴权与双 Token 轮换策略 | 未开始 | - | - |
| 18 | 阶段三：Web 服务开发与框架进阶 | 第3周-第9次 | `03-web-services/06-web-security` | 安全防御：CORS、CSRF、XSS 防护、SQL/NoSQL 注入拦截、请求限流（Rate Limiting） | 未开始 | - | - |
| 19 | 阶段四：数据持久化与缓存 | 第4周-第10次 | `04-database-and-cache/01-relational-databases` | 关系型数据库：PostgreSQL / MySQL 核心设计、索引优化与事务隔离级别 | 未开始 | - | - |
| 20 | 阶段四：数据持久化与缓存 | 第4周-第11次 | `04-database-and-cache/02-orm-and-query-builder` | ORM / Query Builder 工具：Prisma、TypeORM 或 Drizzle 的设计与实战 | 未开始 | - | - |
| 21 | 阶段四：数据持久化与缓存 | 第4周-第12次 | `04-database-and-cache/03-redis-caching` | 高性能缓存：Redis 数据结构、缓存雪崩/穿透/击穿解决方案、分布式锁实现 | 未开始 | - | - |
| 22 | 阶段五：工程化、测试与生产部署 | 第5周-第13次 | `05-engineering-and-devops/01-typescript-advanced` | 类型安全：TypeScript 泛型、高级类型编程及与 Node.js 的无缝整合 | 未开始 | - | - |
| 23 | 阶段五：工程化、测试与生产部署 | 第5周-第14次 | `05-engineering-and-devops/02-code-quality` | 代码质量：ESLint、Prettier、Git Hooks（Husky + lint-staged）规范化配置 | 未开始 | - | - |
| 24 | 阶段五：工程化、测试与生产部署 | 第5周-第15次 | `05-engineering-and-devops/03-automated-testing` | 自动化测试：单元测试（Jest / Vitest）与接口测试（Supertest 端到端集成测试） | 未开始 | - | - |
| 25 | 阶段五：工程化、测试与生产部署 | 第5周-第16次 | `05-engineering-and-devops/04-performance-and-logging` | 性能监控与调优：内存泄漏排查（Heap Snapshot、v8-profiler）与 APM/日志追踪（Pino / Winston 结构化日志） | 未开始 | - | - |
| 26 | 阶段五：工程化、测试与生产部署 | 第5周-第17次 | `05-engineering-and-devops/05-docker-and-pm2` | 构建与运维：轻量化 Docker 多阶段构建镜像 & PM2 集群模式配置与平滑重启 | 未开始 | - | - |
| 27 | 阶段五：工程化、测试与生产部署 | 第5周-第18次 | `05-engineering-and-devops/06-github-actions-cicd` | 构建与运维：CI/CD（GitHub Actions 自动化流水线集成） | 未开始 | - | - |

# JavaScript & Node.js 全栈进阶之路 (jsnodestudy)

> 🚀 从零基础到工程化落地，由浅入深构建现代 JavaScript 与 Node.js 全栈技术体系。

---

## 📖 项目简介

本项目旨在系统化模拟并记录从零基础起步、逐步进阶至高级架构的 **JavaScript & Node.js** 学习历程。不仅涵盖语言语法与核心运行时机制，更注重工程实践、底层原理剖析（如 V8、libuv 事件循环、Stream 原理）以及企业级服务端开发规范。

---

## 🗺️ 学习路线图 (Roadmap)

### 阶段一：JavaScript 核心与现代特性 (JavaScript Core)
* **语言基石**：变量作用域、执行上下文、执行栈、内存管理与垃圾回收（V8 GC）
* **类型与对象**：原始类型与引用类型、类型转换陷阱、原型链与继承机制
* **闭包与作用域**：词法作用域、自由变量查找、闭包实战场景与内存泄漏排查
* **ES6+ 进阶**：Class、解构赋值、Symbol / Proxy / Reflect、迭代器与生成器（Generator）
* **异步进化论**：回调地狱 -> Promise 原理与 A+ 规范实现 -> `async/await` 协程机制
* **运行时事件模型**：Event Loop 微任务（Microtask）与宏任务（Macrotask）机制

### 阶段二：Node.js 运行时与核心机制 (Node.js Architecture & Core)
* **架构探秘**：Node.js 体系结构（V8 引擎 + libuv 异步 I/O + 核心 C++ Bindings）
* **事件循环深度解剖**：Timer、Pending callbacks、Idle/Prepare、Poll、Check、Close 六大阶段
* **核心模块实践**：
  * `events`：EventEmitter 发布-订阅模式与手写实现
  * `buffer`：二进制数据处理、内存分配机制（Slab 分配算法）
  * `stream`：Readable, Writable, Duplex, Transform 流式管道与背压（Backpressure）机制
  * `fs`：文件系统同步/异步操作、大文件流式读写
  * `net` / `http`：TCP Socket 通信与原生 HTTP/HTTPS 服务器搭建
* **并发与多任务**：
  * 子进程机制：`child_process` (fork / spawn / exec)
  * 多进程架构：`cluster` 模块与负载均衡
  * 多线程计算：`worker_threads` 与 CPU 密集型任务优化

### 阶段三：Web 服务开发与框架进阶 (Web Frameworks & API)
* **中间件架构原理**：Express 线性调用链 vs Koa 洋葱模型（Onion Model）源码解析
* **企业级框架实践**：NestJS 架构理念（IoC 控制反转、DI 依赖注入、AOP 切面编程）
* **API 设计规范**：RESTful API 最佳实践、GraphQL 基础应用、WebSocket 双向实时通信
* **安全与认证**：
  * Cookie / Session 机制
  * JWT (JSON Web Token) 无状态鉴权与双 Token 轮换策略
  * 安全防御：CORS、CSRF、XSS 防护、SQL/NoSQL 注入拦截、请求限流（Rate Limiting）

### 阶段四：数据持久化与缓存 (Databases & Storage)
* **关系型数据库**：PostgreSQL / MySQL 核心设计、索引优化与事务隔离级别
* **ORM / Query Builder 工具**：Prisma、TypeORM 或 Drizzle 的设计与实战
* **高性能缓存**：Redis 数据结构、缓存雪崩/穿透/击穿解决方案、分布式锁实现

### 阶段五：工程化、测试与生产部署 (Engineering & DevOps)
* **类型安全**：TypeScript 泛型、高级类型编程及与 Node.js 的无缝整合
* **代码质量**：ESLint、Prettier、Git Hooks (Husky + lint-staged) 规范化配置
* **自动化测试**：
  * 单元测试：Jest / Vitest
  * 接口测试：Supertest 端到端集成测试
* **性能监控与调优**：
  * 内存泄漏排查（Heap Snapshot、v8-profiler）
  * APM 性能监控与日志追踪（Pino / Winston 结构化日志）
* **构建与运维**：
  * 容器化：轻量化 Docker 多阶段构建镜像
  * 进程守候：PM2 集群模式配置与平滑重启
  * CI/CD：GitHub Actions 自动化流水线集成

---

## 📂 推荐仓库规划 (Structure)

```text
jsnodestudy/
├── 01-javascript-core/          # JavaScript 语言核心原理与深度特性
│   ├── 01-basics-and-types/     # 类型转换、内存模型
│   ├── 02-scope-and-closure/    # 作用域链与闭包
│   ├── 03-prototype-and-oop/    # 原型机制与类
│   └── 04-async-and-eventloop/  # Promise、Async/Await 与事件循环
├── 02-nodejs-core/              # Node.js 原生底层模块与架构
│   ├── 01-libuv-and-eventloop/  # Node 事件循环原理与测试
│   ├── 02-buffer-and-stream/    # 深入二进制与流管道
│   ├── 03-fs-and-path/          # 文件 I/O
│   ├── 04-network-programming/  # TCP/HTTP 原生网络编程
│   └── 05-cluster-and-worker/   # 多进程与多线程计算
├── 03-web-services/             # Web 服务与框架开发
│   ├── 01-native-http-server/   # 原生路由与中间件封装
│   ├── 02-express-koa-deep/     # 中间件模型与实战
│   └── 03-nestjs-clean-arch/    # 企业级分层架构实战
├── 04-database-and-cache/       # 数据库与缓存交互
│   ├── 01-prisma-orm/           # 现代 ORM 实践
│   └── 02-redis-cache/          # 缓存与会话管理
├── 05-engineering-and-devops/   # 工业级工程化与测试
│   ├── 01-typescript-configs/   # TS 规范与构建
│   ├── 02-unit-and-e2e-testing/ # 单元与集成测试套件
│   └── 03-docker-and-ci/        # 容器部署与 GitHub Actions
├── docs/                        # 学习笔记与架构图谱
└── README.md                    # 项目总览
```

---

## 🛠️ 环境准备 (Prerequisites)

* **Node.js**: `>= 20.x LTS` (推荐使用 [nvm](https://github.com/nvm-sh/nvm) 管理版本)
* **包管理器**: `npm` / `pnpm` (推荐 `pnpm`)
* **Git**: `>= 2.30`

---

## 📄 开源许可 (License)

本项目基于 [MIT](LICENSE) 协议开源。

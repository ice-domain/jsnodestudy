# 02 企业级框架实践：NestJS 架构理念（IoC 控制反转、DI 依赖注入、AOP 切面编程）

> 学习日期：2026-12-24（第 3 周 - 第 7 次课）

## 我的疑问

刚觉得自己懂了 Express/Koa，转头看招聘要求又到处写着 NestJS，一打开文档扑面而来三个大词：**IoC（控制反转）**、**DI（依赖注入）**、**AOP（切面编程）**，还有 Guard、Interceptor、Pipe、Exception Filter 一堆名词，看得我直发懵：
1. 我在 `OrderService` 里直接 `new MySQLRepository()` 不也挺方便吗？**为啥非要搞个“IoC 容器”把对象创建权交出去？**
2. **IoC 和 DI 到底是不是一回事？** 它们怎么就能让单元测试变简单了？
3. NestJS 里既然已经有 `Middleware`（中间件）了，**干嘛还要再发明 `Guard`、`Interceptor`、`Pipe`、`Exception Filter`？** 它们到底按什么顺序执行？
4. 如果两个服务互相依赖（`ServiceA` 依赖 `ServiceB`，`ServiceB` 又依赖 `ServiceA`），IoC 容器岂不是会无限死循环？

## 我的理解

1. **为什么不要在类里面直接 `new` 依赖？（硬编码耦合之痛）**
   - 如果 `OrderService` 内部写死 `this.db = new MySQLRepository()`，以后想把数据库换成 PostgreSQL，或者写单元测试时想换成假的内存数据库（Mock），都得**硬改业务代码**！
   - 这种“我自己决定要造哪个依赖”的做法叫正转控制，耦合度极高。

2. **IoC（控制反转）vs DI（依赖注入）**
   - **IoC 是一种设计思想**：把“创建和管理对象生命周期（比如单例还是每次新建）”的权力，从业务类手里**反转**交给一个统一的“大管家”（**IoC 容器**）。
   - **DI 是实现 IoC 最常用的手段**：业务类只负责在构造函数里“点菜”（声明 `constructor(repo, notifier)`，我需要一个仓库和一个通知器），容器在启动或解析时自动把对应的实例**塞（注入）进来**。
   - **好处立竿见影**：
     - 换实现只要改一行注册配置，业务类代码一个字不用动；
     - 默认 **Singleton（单例）** 复用实例省内存，需要隔离状态时也可以设成 **Transient（瞬态，每次新建）**；
     - 解析时用 `resolving` 集合记录正在创建的依赖，一旦发现 `A -> B -> A` 这种**循环依赖**，就能立刻报错提示，而不是等到栈溢出（`RangeError: Maximum call stack size exceeded`）。

3. **AOP（切面编程）与 NestJS 请求生命周期**
   - 以前用 Express/Koa，鉴权、参数校验、日志计时、包装返回格式、异常处理全堆在中间件里，时间一长很难分清职责。
   - NestJS 的做法是把**与核心业务无关的横切关注点（Cross-Cutting Concerns）**拆分成职责清晰的独立层，像给业务代码包了一层层有序的“防护罩”：
     1. **Middleware（中间件）**：最外层，处理最通用的 HTTP 事务（如记录请求日志、加请求 ID）。
     2. **Guard（守卫）**：专门管“你有没有权限进来”（返回 `true/false`，不通过直接拦截，控制器根本不会执行）。
     3. **Interceptor - Before（拦截器前段）**：像 Koa 洋葱前半段，记录开始时间、准备包装响应。
     4. **Pipe（管道）**：专门做**参数转换和校验**（比如把 URL 里传来的字符串 `"42"` 转成数字 `42`，不是数字直接抛 400）。
     5. **Controller → Service（控制器与服务）**：终于只剩下干净纯粹的业务逻辑！
     6. **Interceptor - After（拦截器后段）**：像 Koa 洋葱后半段，计算真实耗时，统一把返回值包成 `{ success: true, data, costMs }`。
     7. **Exception Filter（异常过滤器）**：不管哪一层抛出了错误，统一在这里兜底，翻译成规范的错误 JSON 响应（如 400 / 403 / 404 / 500）。

4. **和上一节 Express / Koa 的联系**
   - 写完这一节我恍然大悟：**NestJS 并没有抛弃中间件，而是在底层复用 Express/Fastify 的基础上，用 IoC/DI 管好对象关系，用 AOP 把“万能中间件”拆分成专人专岗的流水线**，非常适合多人协作的中大型项目。

## 代码实验

因为不装任何 npm 包和 TypeScript 编译环境，这次我用纯 Node.js 复刻了 NestJS 最核心的两套理念：
- [01-ioc-and-di-container.js](./01-ioc-and-di-container.js)：
  - 先展示紧耦合写法（内部写死 `new MySQLRepository()`），再手写一个支持 `useClass` / `useValue` / `useFactory`、`singleton` / `transient` 作用域、以及**循环依赖检测**的迷你 `IoCContainer`；
  - 演示如何在**不修改 `OrderService` 一行代码**的前提下，把真实数据库一键切换成测试用的 `InMemoryMockRepository`；
  - 验证单例复用（`===`）与循环依赖友好报错。
- [02-aop-request-lifecycle.js](./02-aop-request-lifecycle.js)：
  - 手写一套完整的 NestJS 风格请求管线：`Middleware → Guard → Interceptor(before) → Pipe → Controller/Service → Interceptor(after) → Exception Filter`；
  - 连续模拟 4 个请求：正常请求（字符串 `"42"` 被 Pipe 转成数字 `42`，响应被 Interceptor 自动包装并计时）、无权限请求（Guard 直接拦截，Controller 不执行）、非法参数 `"abc"`（Pipe 抛 400，Exception Filter 接管）、业务查不到数据 `999`（Service 抛 404，Exception Filter 接管）。

运行命令：

```bash
node 03-web-services/02-nestjs-architecture/01-ioc-and-di-container.js
node 03-web-services/02-nestjs-architecture/02-aop-request-lifecycle.js
```

## 踩坑

1. **把“依赖注入”想成必须用装饰器魔法**：装饰器（`@Injectable()`、`@Inject()`）和 `reflect-metadata` 只是 NestJS 为了写起来省力做的语法糖！底层本质就是**一张 `token -> provider` 的注册表 + 构造函数传参**。去掉装饰器用纯 JS 写一遍，一下子就通透了。
2. **忘了处理循环依赖**：写迷你容器递归 `resolve(dep)` 时，遇到 `ServiceA -> ServiceB -> ServiceA` 直接无限递归爆栈了。加上一个 `resolving` Set 记录当前调用链，就能打印出超清晰的依赖环路径 `ServiceA -> ServiceB -> ServiceA`。
3. **在单例 Service 上乱挂“请求级状态”**：NestJS 默认所有 Provider 都是单例（Singleton），如果把某个用户的临时信息存到 `this.currentUser` 上，并发请求一来就会串数据！每个请求独有的信息应该通过参数/上下文传递，或者明确了解作用域差异。
4. **混淆 `Middleware`、`Guard` 和 `Pipe` 的职责**：初学时容易把鉴权和参数校验全塞进 `Middleware`。记住一句话：**`Middleware` 管通用请求进出，`Guard` 管“能不能访问”，`Pipe` 管“参数对不对/怎么转”，`Interceptor` 管“前后包裹加工”，`Exception Filter` 管“报错怎么回”。**

## 小结

今天把 NestJS 最吓人的三个词彻底拆解明白了：**IoC 是把对象创建权交给容器，DI 是通过构造函数自动把依赖递给你（解耦+好测试+防循环依赖），AOP 则是把鉴权、校验、日志、异常处理拆成各司其职的切面层。** 以后再写企业级后端项目，就不会把所有代码全糊在一个文件里了！

# 02 ORM / Query Builder 工具：Prisma、TypeORM 或 Drizzle 的设计与实战

> 学习日期：2027-01-02（第 4 周 - 第 11 次课）

## 我的疑问

昨天刚手写完建表、外键、索引和事务 SQL，感觉直接用字符串拼 SQL 还是挺累的：字段名容易拼错、返回值没类型提示、还要手动把扁平的 `JOIN` 行组装成嵌套对象。今天开始学 ORM / Query Builder，我有一连串好奇：
1. **原生 SQL、Query Builder、ORM 三者到底差在哪？** 它们是不是“高级取代低级”的关系？
2. 大家天天讨论的 **Prisma、TypeORM、Drizzle** 设计理念到底有什么不一样？新手选型该怎么挑？
3. 经常听老手吐槽 **ORM 的 N+1 查询问题** 和 **“不知道它背地里发了什么 SQL”**，这到底是怎么一回事？
4. **Query Builder 的 `?` 占位符真的万能吗？** 如果表名、列名、排序方向也是前端传的，怎么办？

## 我的理解

1. **三层抽象的关系：控制力 vs 开发效率的权衡**
   - **原生 SQL（`pg` / `mysql2` / `node:sqlite`）**：控制力最强、零黑盒，但拼动态条件繁琐、结果映射和类型推导全靠手写。
   - **Query Builder（Knex、Kysely、Drizzle Core）**：用链式 JS/TS API 安全地构造 SQL，**天然使用参数化占位符 `?` / `$1`** 防注入；保留 SQL 的思考方式和透明性（随时能 `.toSQL()` 看生成了什么）。
   - **ORM（Object-Relational Mapping，如 Prisma、TypeORM、Sequelize）**：把“表 ↔ 类/对象”、“行 ↔ 实例”映射起来，提供关联加载（`include` / `relations`）、迁移（Migration）、事务封装，业务 CRUD 写起来飞快；代价是要警惕隐藏的慢 SQL 和 N+1。

2. **Prisma、TypeORM、Drizzle 三大主流工具对比**

| 维度 | Prisma | TypeORM | Drizzle |
| --- | --- | --- | --- |
| **设计流派** | **Schema-first**（独立 `.prisma` DSL + 代码生成客户端） | **Code-first**（TS Class + 装饰器） | **SQL-like TS**（TS 定义表结构 + 贴近原生 SQL 的 API） |
| **架构模式** | 类 Data Mapper / Repository（统一 `prisma.user.findMany()`） | **同时支持** Active Record（`user.save()`）和 Data Mapper | 轻量 Query Builder + 可选 Relational Queries |
| **心智模型** | 对象图操作，`include` 很像查 JSON | 偏 Java Hibernate / OOP 习惯 | “会 SQL 就会 Drizzle”，几乎零黑盒 |
| **性能/体积** | 早期靠 Rust Query Engine（新版本持续轻量化/支持 driver adapters），DX 极佳 | 纯 JS/TS，生态老牌但历史包袱和部分类型边界坑较多 | 零重型引擎、体积极小，适合 Serverless / Edge |

3. **Active Record vs Data Mapper**
   - **Active Record**（实体自带 `save()` / `delete()`）：写小脚本很顺手，但业务模型和数据库强耦合。
   - **Data Mapper / Repository**（实体是纯 JS 对象，读写收口在 `Repository` 或 `Client`）：职责清晰、好做投影（默认不查 `password_hash`）和单元测试。

4. **ORM 头号性能杀手：N+1 查询问题**
   - 场景：查出 20 个用户（**1** 条 SQL），然后在 `for` / `map` 循环里逐个查该用户的文章（**20** 条 SQL），总共 **21 条 SQL**！数据量一到几千用户，数据库直接被打挂。
   - 两大标准解法：
     - **解法 A（`LEFT JOIN` + JS `Map` 聚合）**：只发 **1** 条 SQL；要注意没关联记录的行 `p_id` 是 `null`，且如果同时 `JOIN` 两张 1:N 表会产生笛卡尔积行数膨胀。
     - **解法 B（Batch `WHERE user_id IN (...)` 预加载）**：发 **2** 条 SQL（这正是 Prisma `include` 的经典策略），既消除 N+1 又避免多表 1:N 笛卡尔积。

## 代码实验

继续利用当前 Node.js `v26.14.0` 自带的 `node:sqlite` 内存数据库，零外部依赖地亲手实现迷你版 Query Builder 与迷你版 ORM，并给底层挂上 **SQL 追踪器**，让每一条发出去的 SQL 清清楚楚：

- [01-query-builder-and-drizzle-style.js](./01-query-builder-and-drizzle-style.js)：
  - 对比**危险的字符串拼接 SQL 注入**（`' OR '1'='1` 拖出整张表）和**参数化 Query Builder**（自动转成 `?` 绑定，查出 0 行）；
  - 手写 Drizzle 风格的 `select / from / innerJoin / where(eq, gt, inArray, and, or) / orderBy / limit / offset / insert / update / delete`，支持 `.toSQL()` 预览实际 SQL；
  - 验证标识符安全校验（拦截非法列名）与无 `WHERE` 的 `UPDATE` / `DELETE` 安全护栏，并处理 `inArray('id', [])` 空数组边界。
- [02-mini-orm-and-n-plus-one.js](./02-mini-orm-and-n-plus-one.js)：
  - 封装 `createSqlTracer` 打印和统计 SQL 执行条数；
  - 同场对比 **Active Record**（`user.save()`）与 **Data Mapper / Prisma 风格**（`orm.user.findUnique()` 默认隐藏 `password_hash`）；
  - 准备 20 个用户（第 20 位故意 0 篇文章），实测 **N+1 坏写法（21 条 SQL）** vs **`LEFT JOIN` 聚合（1 条 SQL）** vs **Batch `IN (...)` 预加载（2 条 SQL）**，并断言三者输出结果完全一致；
  - 演示交互式事务 `orm.$transaction(...)` 在中途触发 `UNIQUE` 冲突时整批自动 `ROLLBACK`。

运行命令：

```bash
node 04-database-and-cache/02-orm-and-query-builder/01-query-builder-and-drizzle-style.js
node 04-database-and-cache/02-orm-and-query-builder/02-mini-orm-and-n-plus-one.js
```

## 踩坑

1. **误以为用了 Query Builder 就绝对防 SQL 注入**：参数化占位符 `?` **只能绑定“值”**，不能绑定表名、列名、排序方向（`ASC`/`DESC`）。如果把前端传来的 `sortBy` 直接拼进 `ORDER BY ${sortBy}`，一样会被注入！必须加正则校验或白名单映射。
2. **`inArray('id', [])` 空数组的语法炸弹**：业务里经常按 `ids` 列表批量查，如果刚好传了个空数组 `[]`，偷懒拼成 `WHERE id IN ()` 会直接报 SQL 语法错，正确做法是短路返回永远为假的 `1 = 0`。
3. **写 `LEFT JOIN` 聚合时忘了过滤 `p_id === null`**：像实验里第 20 位用户没有发过文章，`LEFT JOIN` 仍会给他返回一行，`posts` 字段全为 `null`。如果不判空，会误往 `user.posts` 数组里塞进一条 `{ id: null, title: null }` 的假文章！
4. **ORM 一不小心就泄漏 `password_hash`**：Active Record 风格经常图省事 `SELECT *`，直接把整行对象丢给接口返回就闯祸了。养成习惯用 `select` 显式投影（或默认排除敏感列），上线安全得多。
5. **用 ORM 时从不打开 SQL 日志**：写的时候觉得 `users.map(...)` 很优雅，真到数据变多才发现 1 次接口请求打了上百条 SQL。学习与调试阶段一定要把 Query Log 打开！

## 小结

今天亲手写完迷你 Query Builder 和迷你 ORM 后，对 Prisma、TypeORM、Drizzle 这些工具彻底“祛魅”了：**它们本质上都是在帮你安全地拼 SQL、把行映射成对象、顺带管好事务和关联加载。** 不管用哪个框架，心里都要装着真实执行的 SQL——学会看日志、防注入、避 N+1，才算真正驾驭了 ORM。

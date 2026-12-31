# 01 关系型数据库：PostgreSQL / MySQL 核心设计、索引优化与事务隔离级别

> 学习日期：2026-12-31（第 4 周 - 第 10 次课）

## 我的疑问

之前做后端练习一直是把数据丢进内存数组或 `Map` 里，重启一下全没了。今天正式迈进数据库阶段，我脑子里冒出一堆问题：
1. **关系型数据库为啥非要把数据拆成好几张表（范式化）**，还要写一堆外键和 `JOIN`？全塞进一张大宽表不好吗？
2. 大家都说“查询慢就加索引”，那 **索引到底是啥数据结构？为啥有时候加了复合索引还是全表扫描（`SCAN`）？**
3. **PostgreSQL 和 MySQL 到底有啥核心区别**？平时大家聊的“聚簇索引”“回表”“堆表”听着好玄乎。
4. **事务隔离级别（RU / RC / RR / Serializable）** 里，脏读、不可重复读、幻读三个词每次背完就忘，而且为啥 PostgreSQL 默认是 `READ COMMITTED`，MySQL InnoDB 默认却是 `REPEATABLE READ`？

## 我的理解

1. **核心设计：范式化拆表 + 约束守底线**
   - 如果把“用户信息 + 商品信息 + 订单信息”全塞进一张大表，会产生三个毛病：**数据冗余**（同一个用户改一次邮箱要改 1000 行）、**更新/插入/删除异常**（删光订单连用户记录都没了）。
   - 三大范式（1NF 字段原子不可再分 → 2NF 消除部分依赖 → 3NF 消除传递依赖）就是教我们把实体拆成 `users`、`products`、`orders`、`order_items`，用 **主键（PRIMARY KEY）+ 外键（FOREIGN KEY）** 维护关联，再用 `CHECK`、`UNIQUE`、`NOT NULL` 把脏数据挡在数据库门外。
   - **反范式权衡**：读多写少的统计报表或订单快照（例如下单时的 `unit_price` 必须冗余存到 `order_items` 里，不能每次现查 `products.price`！），这是业务上的合理冗余。
   - **PostgreSQL vs MySQL（InnoDB）直观对比**：
     - **存储结构**：MySQL InnoDB 是**聚簇索引**（主键 B+Tree 叶子节点直接存整行数据），二级索引叶子节点存主键值，查非覆盖列需要**回表**；PostgreSQL 是**堆表（Heap）**，所有索引（含主键）叶子节点都存物理位置 `ctid`。
     - **默认隔离级别**：PostgreSQL 默认 `READ COMMITTED`，MySQL InnoDB 默认 `REPEATABLE READ`。
     - **特性偏好**：PostgreSQL 对复杂 SQL、窗口函数、`JSONB`、Transactional DDL 支持极强；MySQL 生态成熟、Web 中小项目与读多写少场景普及率高。

2. **索引优化：B-Tree / B+Tree 与最左前缀原则**
   - 没索引时找一条数据只能**全表扫描（Full Table Scan）**，复杂度 $O(N)$；加了 **B+Tree / B-Tree 索引** 后相当于给书加了有序目录，查询复杂度降到 $O(\log N)$。
   - **复合索引 `(a, b, c)` 的最左前缀原则**：索引是先按 `a` 排、再按 `b` 排、最后按 `c` 排的。
     - `WHERE a = ?`、`WHERE a = ? AND b = ?`、`WHERE a = ? AND b = ? AND c >= ?` 都能走索引；
     - 跳过 `a` 直接查 `WHERE b = ?` 就相当于只知道“第二个字”，翻不了字典，只能退回全表扫描！
   - **覆盖索引（Covering Index）**：如果 `SELECT` 的列全都在索引里，数据库连“回表”都省了，直接从索引树吐结果（`EXPLAIN QUERY PLAN` 里会看到 `USING COVERING INDEX`）。
   - **常见索引失效陷阱**：对索引列包函数（如 `WHERE LOWER(status) = 'paid'`、`strftime('%Y', created_at) = '2026'`）、前置模糊匹配 `LIKE '%foo'`、隐式类型转换。

3. **事务 ACID 与四大隔离级别**
   - **ACID**：**原子性**（要么全成要么全回滚）、**一致性**（转账前后总额守恒、约束不被破坏）、**隔离性**（并发事务互不乱踩脚）、**持久性**（提交后断电不丢）。
   - **并发三大读问题**：
     - **脏读（Dirty Read）**：读到了别人**还没提交**、后来却回滚的修改。
     - **不可重复读（Non-Repeatable Read）**：同一事务里两次读**同一行**，结果不一样（别人中途 `UPDATE` 并提交了）。
     - **幻读（Phantom Read）**：同一事务里两次按**同一范围条件**查行数，结果多/少了几行（别人中途 `INSERT/DELETE` 并提交了）。
   - **四大隔离级别速查**：

| 隔离级别 | 脏读 | 不可重复读 | 幻读 | 常见默认 |
| --- | --- | --- | --- | --- |
| `READ UNCOMMITTED` | 可能 | 可能 | 可能 | - |
| `READ COMMITTED` | 避免 | 可能 | 可能 | **PostgreSQL 默认** |
| `REPEATABLE READ` | 避免 | 避免 | 理论可能* | **MySQL InnoDB 默认** |
| `SERIALIZABLE` | 避免 | 避免 | 避免 | SQLite 默认 |

   > *注：PostgreSQL 的 MVCC 快照读不会看到幻影行，但可能出现“写偏斜（Write Skew）”；MySQL InnoDB 的 RR 通过 **MVCC（快照读）+ Next-Key Lock 临键锁（当前读）** 解决了绝大多数幻读问题。

## 代码实验

因为当前 Node.js 环境（`v26.14.0`）自带了内置模块 `node:sqlite`，我们可以零依赖地用**真实 SQL 引擎**跑建表、约束、`EXPLAIN QUERY PLAN` 和事务回滚；同时 SQLite 默认只支持串行化，所以我又用纯 JS 写了一个**四大隔离级别并发模拟器**，把脏读、不可重复读、幻读在眼前跑一遍：

- [01-schema-and-indexes.js](./01-schema-and-indexes.js)：
  - 使用 `node:sqlite` 内存库搭建 3NF 电商表（`users` / `products` / `orders` / `order_items`），演示对比关闭与开启 `PRAGMA foreign_keys` 时孤儿外键的放行/拦截、验证订单快照字段与 `JOIN` 聚合查询；
  - 批量写入 50,000 条订单，对比加复合索引 `(user_id, status, created_at)` 前后的 `EXPLAIN QUERY PLAN` 和耗时；
  - 亲眼验证**最左前缀失效**（只查 `status`）、**函数包列失效**（`LOWER(status)`）、**前导通配符失效**（`LIKE '%0009'` vs 前缀范围查询），以及**覆盖索引**（`USING COVERING INDEX`）。
- [02-transactions-and-isolation.js](./02-transactions-and-isolation.js)：
  - 用 `node:sqlite` 真实执行银行转账 `BEGIN` / `COMMIT` / `ROLLBACK` 实验，配合 `CHECK (balance >= 0)` 约束验证异常回滚后总额严格守恒；
  - 用纯 JS 实现一个带版本号和事务快照（Snapshot / Read View）的并发模拟器，分别在 `READ UNCOMMITTED`、`READ COMMITTED`、`REPEATABLE READ`、`SERIALIZABLE` 四个级别下重现**脏读、不可重复读、幻读**，并打印最终对比矩阵。

运行命令：

```bash
node 04-database-and-cache/01-relational-databases/01-schema-and-indexes.js
node 04-database-and-cache/01-relational-databases/02-transactions-and-isolation.js
```

## 踩坑

1. **外键约束在不同驱动/工具里的默认开关不一样**：原生 SQLite CLI/C API 为了历史兼容默认关闭 `PRAGMA foreign_keys = OFF`，我照搬老经验去写“先验证默认放行孤儿订单”，结果在 Node.js `v26.14.0` 的 `node:sqlite` 里直接报错 `FOREIGN KEY constraint failed`——原来 `node:sqlite` 已经默认帮我们打开了 `foreign_keys = 1`！所以跨环境还是应该显式确认并开启外键约束。
2. **以为 `ORDER_ITEMS` 不需要存单价**：一开始觉得 3NF 要彻底去冗余，后来一想商品明年涨价了，历史订单总金额岂不是跟着全变了？原来**历史快照字段属于业务必须的合理反范式**。
3. **只测 100 条数据就觉得“索引没快多少”**：数据量小时全表扫描本来就在微秒级，甚至维护索引还有额外写入开销；把测试数据拉到 50,000 条之后，`SCAN` 和 `SEARCH USING COVERING INDEX` 的差距立马就拉开了一个数量级。
4. **把 `REPEATABLE READ` 想成“绝对安全零并发 bug”**：查资料才知道，即便有 MVCC 快照读，两个事务并发做“读余额 → 判断 → 扣钱”的业务（**更新丢失 / 写偏斜**）仍可能出问题，生产里常需要 `SELECT ... FOR UPDATE` 悲观锁或带版本号的乐观锁配合。

## 小结

今天从“为什么拆表”一路实验到了“索引怎么走、事务怎么隔”，最深的体会是：**数据库不是哑巴存储桶，把约束、索引和事务用对了，能替后端挡掉一大半数据错乱和慢查询。** 查慢 SQL 别靠猜，先看 `EXPLAIN`；写资金/库存变更别裸跑，先包事务再选对锁和隔离级别。

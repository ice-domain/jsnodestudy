/**
 * 02-mini-orm-and-n-plus-one.js
 * 实验目标（使用 Node.js 内置 node:sqlite 内存数据库，零外部依赖）：
 *   1. 给数据库包装一个 SQL 执行计数器/日志器，让每次 ORM 背后偷偷发的 SQL 无处遁形
 *   2. 直观对比两种经典 ORM 架构模式：
 *      - Active Record（实体自带 save/delete，类似 TypeORM 的 BaseEntity）
 *      - Data Mapper / Repository（实体只是纯数据对象，操作收口在 Repository / Prisma Client）
 *   3. 复现并解决 ORM 头号性能杀手：N+1 查询问题
 *      - 坏写法（循环里懒加载关联）：1 + 20 = 21 条 SQL
 *      - 解法 A（LEFT JOIN + JS Map 聚合）：1 条 SQL
 *      - 解法 B（Prisma include 风格批量 IN 预加载）：2 条 SQL，且多表 1:N 不会出现笛卡尔积行数爆炸
 *   4. 演示敏感字段默认投影（select）与交互式事务（$transaction 失败自动回滚）
 *
 * 运行：node 04-database-and-cache/02-orm-and-query-builder/02-mini-orm-and-n-plus-one.js
 */

'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

/**
 * 轻量 SQL 追踪器：类似 Prisma 的 log: ['query'] 或 TypeORM 的 logging: true。
 * 学 ORM 时强烈建议打开 SQL 日志，不然很容易写了 3 行代码却发了 30 条 SQL！
 */
function createSqlTracer(db) {
  const logs = [];
  return {
    logs,
    reset() {
      logs.length = 0;
    },
    get count() {
      return logs.length;
    },
    all(sql, ...params) {
      logs.push({ sql, params });
      return db.prepare(sql).all(...params);
    },
    get(sql, ...params) {
      logs.push({ sql, params });
      return db.prepare(sql).get(...params);
    },
    run(sql, ...params) {
      logs.push({ sql, params });
      return db.prepare(sql).run(...params);
    },
    exec(sql) {
      db.exec(sql);
    },
  };
}

// ---------- 模式 A：Active Record（TypeORM BaseEntity 风格） ----------
// 特点：简单直观，实体对象自己就知道怎么 save() / remove()；
// 缺点：业务对象和数据库耦合紧，后期做单元测试 mock 比较麻烦。
class ActiveRecordUser {
  static #tracer = null;

  static bind(tracer) {
    ActiveRecordUser.#tracer = tracer;
  }

  constructor({ id = null, name, email, password_hash = 'hashed_default' }) {
    this.id = id;
    this.name = name;
    this.email = email;
    this.password_hash = password_hash;
  }

  save() {
    const tracer = ActiveRecordUser.#tracer;
    if (this.id === null) {
      const res = tracer.run(
        'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
        this.name,
        this.email,
        this.password_hash
      );
      this.id = Number(res.lastInsertRowid);
    } else {
      tracer.run(
        'UPDATE users SET name = ?, email = ? WHERE id = ?',
        this.name,
        this.email,
        this.id
      );
    }
    return this;
  }

  static findById(id) {
    const row = ActiveRecordUser.#tracer.get(
      'SELECT id, name, email, password_hash FROM users WHERE id = ?',
      id
    );
    return row ? new ActiveRecordUser({ ...row }) : null;
  }
}

// ---------- 模式 B：Data Mapper / Repository（Prisma Client 风格） ----------
// 特点：数据对象是纯粹的普通 JS 对象（DTO），所有 SQL 逻辑集中在 Repository/Client 里；
//       支持 select 显式投影（防止把 password_hash 泄漏给前端）和 include 关联加载。
const USER_ALLOWED_FIELDS = new Set(['id', 'name', 'email', 'password_hash']);
const POST_ALLOWED_FIELDS = new Set(['id', 'user_id', 'title', 'created_at']);

function pickSelectCols(selectObj, allowedSet, defaultCols) {
  if (!selectObj) return defaultCols;
  const cols = Object.entries(selectObj)
    .filter(([, enabled]) => Boolean(enabled))
    .map(([key]) => {
      if (!allowedSet.has(key)) {
        throw new Error(`未知字段: ${key}`);
      }
      return key;
    });
  if (cols.length === 0) {
    throw new Error('select 至少需要包含一个字段');
  }
  return cols;
}

function createMiniPrismaClient(tracer) {
  const client = {
    user: {
      create({ data }) {
        const res = tracer.run(
          'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
          data.name,
          data.email,
          data.password_hash ?? 'hashed_secret'
        );
        return client.user.findUnique({
          where: { id: Number(res.lastInsertRowid) },
          select: { id: true, name: true, email: true },
        });
      },

      findUnique({ where, select }) {
        const cols = pickSelectCols(select, USER_ALLOWED_FIELDS, ['id', 'name', 'email']);
        const row = tracer.get(
          `SELECT ${cols.join(', ')} FROM users WHERE id = ?`,
          where.id
        );
        return row ? { ...row } : null;
      },

      /**
       * 模仿 Prisma 的 findMany({ select, include: { posts: true } })
       * 关键：当 include.posts 为 true 时，用 1 条 `WHERE user_id IN (?, ?, ...)` 批量拉取，
       *      再在内存里用 Map 按 user_id 组装，避免 N+1，也避免多表 JOIN 笛卡尔积！
       */
      findMany({ select, include } = {}) {
        // 默认不查 password_hash，踩坑防护：防止接口直接 `res.json(user)` 泄漏敏感列
        const defaultUserCols = ['id', 'name', 'email'];
        const wantPosts = Boolean(include && include.posts);
        const requestedCols = pickSelectCols(select, USER_ALLOWED_FIELDS, defaultUserCols);
        // 如果需要 include 关联，但调用方忘了 select id，我们内部必须补查 id 来做关联键
        const needInternalId = wantPosts && !requestedCols.includes('id');
        const queryCols = needInternalId ? ['id', ...requestedCols] : requestedCols;

        const users = tracer
          .all(`SELECT ${queryCols.join(', ')} FROM users ORDER BY id ASC`)
          .map((r) => ({ ...r }));

        if (!wantPosts || users.length === 0) {
          return users;
        }

        const userIds = users.map((u) => u.id);
        const placeholders = userIds.map(() => '?').join(', ');
        const posts = tracer
          .all(
            `SELECT id, user_id, title, created_at FROM posts WHERE user_id IN (${placeholders}) ORDER BY id ASC`,
            ...userIds
          )
          .map((r) => ({ ...r }));

        // 用 Map 按 user_id 分组：时间复杂度 O(U + P)，千万别在 users.map 里套 posts.filter（O(U * P)）
        const postsByUser = new Map();
        for (const post of posts) {
          if (!postsByUser.has(post.user_id)) {
            postsByUser.set(post.user_id, []);
          }
          postsByUser.get(post.user_id).push(post);
        }

        return users.map((user) => {
          const attached = { ...user, posts: postsByUser.get(user.id) ?? [] };
          if (needInternalId) {
            delete attached.id;
          }
          return attached;
        });
      },
    },

    post: {
      create({ data }) {
        const res = tracer.run(
          'INSERT INTO posts (user_id, title, created_at) VALUES (?, ?, ?)',
          data.user_id,
          data.title,
          data.created_at ?? '2027-01-02'
        );
        return {
          id: Number(res.lastInsertRowid),
          user_id: data.user_id,
          title: data.title,
        };
      },

      findMany({ where, select } = {}) {
        const cols = pickSelectCols(select, POST_ALLOWED_FIELDS, ['id', 'user_id', 'title', 'created_at']);
        if (where && where.user_id !== undefined) {
          return tracer
            .all(`SELECT ${cols.join(', ')} FROM posts WHERE user_id = ? ORDER BY id ASC`, where.user_id)
            .map((r) => ({ ...r }));
        }
        return tracer.all(`SELECT ${cols.join(', ')} FROM posts ORDER BY id ASC`).map((r) => ({ ...r }));
      },
    },

    /**
     * 模仿 Prisma 的交互式事务 `prisma.$transaction(async (tx) => { ... })`
     * （因为 node:sqlite 是同步 API，这里用同步回调演示同样语义）
     */
    $transaction(fn) {
      tracer.exec('BEGIN');
      try {
        const result = fn(client);
        tracer.exec('COMMIT');
        return result;
      } catch (err) {
        tracer.exec('ROLLBACK');
        throw err;
      }
    },
  };

  return client;
}

/**
 * 另一种消除 N+1 的经典解法：单条 LEFT JOIN + JS Map 去重聚合
 * （Drizzle / TypeORM QueryBuilder 常用）
 */
function loadUsersWithPostsByJoin(tracer) {
  const rows = tracer.all(`
    SELECT
      u.id AS u_id,
      u.name AS u_name,
      u.email AS u_email,
      p.id AS p_id,
      p.user_id AS p_user_id,
      p.title AS p_title,
      p.created_at AS p_created_at
    FROM users u
    LEFT JOIN posts p ON p.user_id = u.id
    ORDER BY u.id ASC, p.id ASC
  `);

  const userMap = new Map();
  for (const row of rows) {
    if (!userMap.has(row.u_id)) {
      userMap.set(row.u_id, {
        id: row.u_id,
        name: row.u_name,
        email: row.u_email,
        posts: [],
      });
    }
    // 注意 LEFT JOIN 下没发帖的用户也会占一行，此时 p_id 为 null，必须过滤掉！
    if (row.p_id !== null) {
      userMap.get(row.u_id).posts.push({
        id: row.p_id,
        user_id: row.p_user_id,
        title: row.p_title,
        created_at: row.p_created_at,
      });
    }
  }
  return Array.from(userMap.values());
}

function main() {
  const rawDb = new DatabaseSync(':memory:');
  const tracer = createSqlTracer(rawDb);

  try {
    tracer.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL
      );

      CREATE TABLE posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    ActiveRecordUser.bind(tracer);
    const orm = createMiniPrismaClient(tracer);

    console.log('=== 实验 1：Active Record vs Data Mapper（Prisma 风格） ===');
    // Active Record：自己调自己 save()
    const arUser = new ActiveRecordUser({
      name: 'User-01',
      email: 'user01@example.com',
      password_hash: 'super_secret_hash_01',
    });
    arUser.save();
    arUser.name = 'User-01 (已改名)';
    arUser.save();
    const fetchedAr = ActiveRecordUser.findById(arUser.id);
    console.log('Active Record 读取结果（默认带了 password_hash）:', fetchedAr);

    // Data Mapper / Prisma 风格：纯对象 + 显式/默认安全投影
    const dmUser = orm.user.findUnique({ where: { id: arUser.id } });
    console.log('Data Mapper 默认读取结果（隐藏 password_hash）:', dmUser);
    assert.equal('password_hash' in dmUser, false);

    // 再准备 19 位用户，凑齐 20 位用户；前 19 位每人 3 篇文章，第 20 位故意 0 篇测 LEFT JOIN 空关联
    for (let i = 2; i <= 20; i++) {
      const num = String(i).padStart(2, '0');
      orm.user.create({ data: { name: `User-${num}`, email: `user${num}@example.com` } });
    }
    for (let uid = 1; uid <= 19; uid++) {
      for (let p = 1; p <= 3; p++) {
        orm.post.create({ data: { user_id: uid, title: `User ${uid} 的第 ${p} 篇笔记` } });
      }
    }

    console.log('\n=== 实验 2：N+1 查询问题复现 vs 两种标准解法 ===');

    // 坏写法：先查 20 个用户（1 条），再在循环里逐个查文章（20 条） => 共 21 条 SQL！
    tracer.reset();
    const naiveUsers = orm.user.findMany();
    const naiveResult = naiveUsers.map((u) => ({
      ...u,
      posts: orm.post.findMany({ where: { user_id: u.id } }),
    }));
    const nPlusOneCount = tracer.count;
    console.log(`[坏写法 - N+1 懒加载循环] 执行 SQL 条数: ${nPlusOneCount}`);
    console.log('  前 3 条 SQL:', tracer.logs.slice(0, 3).map((l) => l.sql));
    assert.equal(nPlusOneCount, 21);

    // 好写法 A：LEFT JOIN 单条 SQL + Map 聚合
    tracer.reset();
    const joinResult = loadUsersWithPostsByJoin(tracer);
    const joinCount = tracer.count;
    console.log(`[好写法 A - LEFT JOIN 聚合] 执行 SQL 条数: ${joinCount}`);
    assert.equal(joinCount, 1);

    // 好写法 B：Prisma include 风格，2 条 SQL（SELECT users + SELECT posts WHERE user_id IN (...)）
    tracer.reset();
    const batchResult = orm.user.findMany({ include: { posts: true } });
    const batchCount = tracer.count;
    console.log(`[好写法 B - Batch IN 预加载] 执行 SQL 条数: ${batchCount}`);
    console.log('  第 2 条 SQL:', tracer.logs[1].sql.replace(/\s+/g, ' ').trim());
    assert.equal(batchCount, 2);

    // 三种写法返回的数据结构必须完全一致（特别是第 20 位 0 篇文章的用户必须是 []）
    assert.deepStrictEqual(joinResult, naiveResult);
    assert.deepStrictEqual(batchResult, naiveResult);
    assert.equal(batchResult[19].posts.length, 0);
    console.log('三种写法输出结构校验完全一致！第 20 位无文章用户 posts =', batchResult[19].posts);

    console.log('\n=== 实验 3：ORM 交互式事务（$transaction 自动回滚） ===');
    const beforeCount = orm.user.findMany().length;
    assert.throws(() => {
      orm.$transaction((tx) => {
        const newUser = tx.user.create({
          data: { name: 'TempUser', email: 'temp@example.com' },
        });
        tx.post.create({ data: { user_id: newUser.id, title: '半成品文章' } });
        // 故意制造一个唯一约束冲突（email 重复），触发整个事务回滚
        tx.user.create({
          data: { name: 'DuplicateEmailUser', email: 'user01@example.com' },
        });
      });
    }, /UNIQUE constraint failed/);

    const afterCount = orm.user.findMany().length;
    console.log(`事务回滚前用户数: ${beforeCount} | 事务失败后用户数: ${afterCount}`);
    assert.equal(afterCount, beforeCount);

    console.log('\n全部 Mini ORM 与 N+1 实验校验通过！');
  } finally {
    rawDb.close();
  }
}

main();

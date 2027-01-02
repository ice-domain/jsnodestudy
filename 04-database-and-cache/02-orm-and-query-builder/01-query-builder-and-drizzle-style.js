/**
 * 01-query-builder-and-drizzle-style.js
 * 实验目标（使用 Node.js 内置 node:sqlite 内存数据库，零外部依赖）：
 *   1. 理解为什么手写字符串拼接 SQL 容易引发 SQL 注入，对比参数化查询（? 占位符）
 *   2. 手写一个轻量级 Drizzle / Knex 风格的链式 Query Builder：
 *      - 支持 select / from / where(eq, gt, inArray, and, or) / orderBy / limit / offset / leftJoin
 *      - 支持 insert / update / delete，并暴露 .toSQL() 方便调试实际生成的 SQL
 *      - 关键安全点：值走 ? 参数绑定，表名/列名/排序方向走白名单校验（因为占位符不能绑标识符！）
 *   3. 实战踩坑演示：
 *      - IN () 空数组会导致 SQL 语法错误，需要特殊处理为 1 = 0
 *      - 链式 Builder 必须返回可组合对象或做好状态隔离，避免一次查询污染另一次查询
 *
 * 运行：node 04-database-and-cache/02-orm-and-query-builder/01-query-builder-and-drizzle-style.js
 */

'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

// 标识符校验：SQL 的表名、列名不能用 `?` 占位符绑定，
// 只能拼进 SQL 字符串，所以必须用严格正则（或表结构白名单）守住底线！
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)?$/;

function safeIdent(name) {
  if (typeof name !== 'string' || !IDENTIFIER_RE.test(name)) {
    throw new Error(`非法 SQL 标识符: ${String(name)}`);
  }
  return name;
}

// ---------- 类似 Drizzle 的轻量级条件构造器（纯函数，返回 { sql, params }） ----------

function eq(column, value) {
  return { sql: `${safeIdent(column)} = ?`, params: [value] };
}

function gt(column, value) {
  return { sql: `${safeIdent(column)} > ?`, params: [value] };
}

function like(column, pattern) {
  return { sql: `${safeIdent(column)} LIKE ?`, params: [pattern] };
}

function inArray(column, values) {
  const col = safeIdent(column);
  // 踩坑点：如果外部传来空数组 []，直接拼 `col IN ()` 在 SQLite/PG/MySQL 里都会报语法错！
  // 正确语义应该是“什么都匹配不到”，返回永远为假的 `1 = 0`。
  if (!Array.isArray(values) || values.length === 0) {
    return { sql: '1 = 0', params: [] };
  }
  const placeholders = values.map(() => '?').join(', ');
  return { sql: `${col} IN (${placeholders})`, params: [...values] };
}

function and(...conditions) {
  const valid = conditions.filter(Boolean);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  return {
    sql: `(${valid.map((c) => c.sql).join(' AND ')})`,
    params: valid.flatMap((c) => c.params),
  };
}

function or(...conditions) {
  const valid = conditions.filter(Boolean);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  return {
    sql: `(${valid.map((c) => c.sql).join(' OR ')})`,
    params: valid.flatMap((c) => c.params),
  };
}

function desc(column) {
  return `${safeIdent(column)} DESC`;
}

function asc(column) {
  return `${safeIdent(column)} ASC`;
}

// ---------- 链式 Query Builder 实现 ----------

class SelectBuilder {
  #db;
  #columns;
  #table = null;
  #joins = [];
  #whereExpr = null;
  #orderBys = [];
  #limitVal = null;
  #offsetVal = null;

  constructor(db, columns = ['*']) {
    this.#db = db;
    // 允许 SELECT * 或 "id", "users.name" 以及简单的 "col AS alias"
    this.#columns = columns.map((col) => {
      if (col === '*') return '*';
      const aliasMatch = col.match(/^([a-zA-Z_][a-zA-Z0-9_.]*)\s+AS\s+([a-zA-Z_][a-zA-Z0-9_]*)$/i);
      if (aliasMatch) {
        return `${safeIdent(aliasMatch[1])} AS ${safeIdent(aliasMatch[2])}`;
      }
      return safeIdent(col);
    });
  }

  from(table) {
    this.#table = safeIdent(table);
    return this;
  }

  leftJoin(table, leftCol, rightCol) {
    this.#joins.push(
      `LEFT JOIN ${safeIdent(table)} ON ${safeIdent(leftCol)} = ${safeIdent(rightCol)}`
    );
    return this;
  }

  innerJoin(table, leftCol, rightCol) {
    this.#joins.push(
      `INNER JOIN ${safeIdent(table)} ON ${safeIdent(leftCol)} = ${safeIdent(rightCol)}`
    );
    return this;
  }

  where(condition) {
    // 支持多次调用 .where(...) 自动用 AND 合并，而不是悄悄覆盖掉前一个条件
    this.#whereExpr = this.#whereExpr ? and(this.#whereExpr, condition) : condition;
    return this;
  }

  orderBy(...exprs) {
    // 允许传 asc('col') / desc('col')，也可以直接传列名（默认 ASC）
    for (const expr of exprs) {
      const m = expr.match(/^([a-zA-Z_][a-zA-Z0-9_.]*)(?:\s+(ASC|DESC))?$/i);
      if (!m) {
        throw new Error(`非法 ORDER BY 表达式: ${expr}`);
      }
      const dir = m[2] ? m[2].toUpperCase() : 'ASC';
      this.#orderBys.push(`${safeIdent(m[1])} ${dir}`);
    }
    return this;
  }

  limit(n) {
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`limit 必须是非负整数: ${n}`);
    }
    this.#limitVal = n;
    return this;
  }

  offset(n) {
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`offset 必须是非负整数: ${n}`);
    }
    this.#offsetVal = n;
    return this;
  }

  toSQL() {
    if (!this.#table) {
      throw new Error('缺少 .from(table)');
    }
    const parts = [`SELECT ${this.#columns.join(', ')} FROM ${this.#table}`];
    const params = [];

    if (this.#joins.length > 0) {
      parts.push(this.#joins.join(' '));
    }
    if (this.#whereExpr) {
      parts.push(`WHERE ${this.#whereExpr.sql}`);
      params.push(...this.#whereExpr.params);
    }
    if (this.#orderBys.length > 0) {
      parts.push(`ORDER BY ${this.#orderBys.join(', ')}`);
    }
    if (this.#limitVal !== null) {
      parts.push('LIMIT ?');
      params.push(this.#limitVal);
    }
    if (this.#offsetVal !== null) {
      parts.push('OFFSET ?');
      params.push(this.#offsetVal);
    }

    return { sql: parts.join(' '), params };
  }

  all() {
    const { sql, params } = this.toSQL();
    return this.#db.prepare(sql).all(...params);
  }

  get() {
    const { sql, params } = this.toSQL();
    return this.#db.prepare(sql).get(...params);
  }
}

class InsertBuilder {
  #db;
  #table;
  #rows = [];

  constructor(db, table) {
    this.#db = db;
    this.#table = safeIdent(table);
  }

  values(data) {
    this.#rows = Array.isArray(data) ? data : [data];
    return this;
  }

  toSQL() {
    if (this.#rows.length === 0) {
      throw new Error('insert().values() 至少需要一条记录');
    }
    // 以第一条记录的列为准，保证批量插入时每一行的列顺序一致
    const cols = Object.keys(this.#rows[0]).map(safeIdent);
    const singleGroup = `(${cols.map(() => '?').join(', ')})`;
    const valuesSql = this.#rows.map(() => singleGroup).join(', ');
    const params = [];
    for (const row of this.#rows) {
      for (const col of cols) {
        if (!(col in row)) {
          throw new Error(`批量插入行缺少字段: ${col}`);
        }
        params.push(row[col]);
      }
    }
    return {
      sql: `INSERT INTO ${this.#table} (${cols.join(', ')}) VALUES ${valuesSql}`,
      params,
    };
  }

  run() {
    const { sql, params } = this.toSQL();
    return this.#db.prepare(sql).run(...params);
  }
}

class UpdateBuilder {
  #db;
  #table;
  #patch = null;
  #whereExpr = null;

  constructor(db, table) {
    this.#db = db;
    this.#table = safeIdent(table);
  }

  set(patch) {
    this.#patch = patch;
    return this;
  }

  where(condition) {
    this.#whereExpr = this.#whereExpr ? and(this.#whereExpr, condition) : condition;
    return this;
  }

  toSQL() {
    if (!this.#patch || Object.keys(this.#patch).length === 0) {
      throw new Error('update().set() 至少需要一个字段');
    }
    // 防误操作小习惯：没有 WHERE 的 UPDATE 在初学者手里最容易把整张表改崩！
    // 这里我们仍然允许显式查表查看，但在实战工具里通常会要求加安全开关。
    if (!this.#whereExpr) {
      throw new Error('出于安全考虑，本练习的 UPDATE 必须显式指定 .where()');
    }
    const cols = Object.keys(this.#patch).map(safeIdent);
    const setSql = cols.map((col) => `${col} = ?`).join(', ');
    const params = cols.map((col) => this.#patch[col]);
    params.push(...this.#whereExpr.params);

    return {
      sql: `UPDATE ${this.#table} SET ${setSql} WHERE ${this.#whereExpr.sql}`,
      params,
    };
  }

  run() {
    const { sql, params } = this.toSQL();
    return this.#db.prepare(sql).run(...params);
  }
}

class DeleteBuilder {
  #db;
  #table;
  #whereExpr = null;

  constructor(db, table) {
    this.#db = db;
    this.#table = safeIdent(table);
  }

  where(condition) {
    this.#whereExpr = this.#whereExpr ? and(this.#whereExpr, condition) : condition;
    return this;
  }

  toSQL() {
    if (!this.#whereExpr) {
      throw new Error('出于安全考虑，本练习的 DELETE 必须显式指定 .where()');
    }
    return {
      sql: `DELETE FROM ${this.#table} WHERE ${this.#whereExpr.sql}`,
      params: [...this.#whereExpr.params],
    };
  }

  run() {
    const { sql, params } = this.toSQL();
    return this.#db.prepare(sql).run(...params);
  }
}

function createQueryBuilder(db) {
  return {
    select: (...cols) => new SelectBuilder(db, cols.length > 0 ? cols : ['*']),
    insert: (table) => new InsertBuilder(db, table),
    update: (table) => new UpdateBuilder(db, table),
    delete: (table) => new DeleteBuilder(db, table),
  };
}

function main() {
  const rawDb = new DatabaseSync(':memory:');

  try {
    rawDb.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL,
        age INTEGER NOT NULL
      );

      CREATE TABLE posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        published INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    const qb = createQueryBuilder(rawDb);

    console.log('=== 实验 1：使用 Query Builder 批量插入与透明预览 SQL ===');
    const insertUsers = qb.insert('users').values([
      { username: 'alice', role: 'admin', age: 28 },
      { username: 'bob', role: 'member', age: 22 },
      { username: 'charlie', role: 'member', age: 31 },
      { username: 'diana', role: 'editor', age: 26 },
    ]);
    console.log('INSERT SQL:', insertUsers.toSQL());
    insertUsers.run();

    qb.insert('posts')
      .values([
        { user_id: 1, title: 'Prisma Schema-first 初体验', published: 1 },
        { user_id: 1, title: '草稿：TypeORM 装饰器笔记', published: 0 },
        { user_id: 2, title: 'Drizzle 为啥这么像原生 SQL', published: 1 },
        { user_id: 4, title: 'Query Builder 参数化防注入', published: 1 },
      ])
      .run();

    console.log('\n=== 实验 2：SQL 注入对比（字符串拼接 vs 参数化 Query Builder） ===');
    const maliciousInput = `' OR '1'='1`;

    // 危险写法：直接把用户输入拼进 SQL 字符串（绝对不要在生产里这样写！）
    const unsafeSql = `SELECT id, username, role FROM users WHERE username = '${maliciousInput}'`;
    const unsafeRows = rawDb.prepare(unsafeSql).all();
    console.log('危险拼接 SQL:', unsafeSql);
    console.log('危险拼接结果（整张表被拖出来了！）:', unsafeRows.map((r) => r.username));
    assert.equal(unsafeRows.length, 4);

    // 安全写法：Query Builder 自动生成 ? 占位符，输入被当成纯粹的字符串字面量
    const safeQuery = qb
      .select('id', 'username', 'role')
      .from('users')
      .where(eq('username', maliciousInput));
    console.log('安全参数化 SQL:', safeQuery.toSQL());
    const safeRows = safeQuery.all();
    console.log('安全参数化结果:', safeRows);
    assert.equal(safeRows.length, 0);

    console.log('\n=== 实验 3：Drizzle 风格组合查询（JOIN + 多条件 AND/OR + 排序分页） ===');
    const complexQuery = qb
      .select('posts.id AS postId', 'posts.title', 'users.username AS author', 'users.age')
      .from('posts')
      .innerJoin('users', 'posts.user_id', 'users.id')
      .where(eq('posts.published', 1))
      .where(or(gt('users.age', 25), eq('users.role', 'member')))
      .orderBy(desc('users.age'), asc('posts.id'))
      .limit(2)
      .offset(0);

    console.log('生成 SQL:', complexQuery.toSQL());
    const complexRows = complexQuery.all();
    console.log('查询结果:', complexRows);
    assert.equal(complexRows.length, 2);
    assert.equal(complexRows[0].author, 'alice');
    assert.equal(complexRows[1].author, 'diana');

    console.log('\n=== 实验 4：踩坑测试 —— inArray 空数组 & 非法标识符拦截 ===');
    const emptyInQuery = qb.select('id', 'username').from('users').where(inArray('id', []));
    console.log('空数组 inArray SQL:', emptyInQuery.toSQL());
    assert.deepStrictEqual(emptyInQuery.all(), []);

    const normalInQuery = qb
      .select('id', 'username')
      .from('users')
      .where(inArray('username', ['bob', 'charlie']));
    console.log('正常 inArray SQL:', normalInQuery.toSQL());
    assert.equal(normalInQuery.all().length, 2);

    // 尝试往列名里注入 SQL 片段，应当立刻被 safeIdent 拦截
    assert.throws(
      () => qb.select('id; DROP TABLE users; --').from('users'),
      /非法 SQL 标识符/
    );
    console.log('非法列名注入已被 safeIdent 成功拦截！');

    // 尝试无 WHERE 的 DELETE，应当立刻被安全护栏拦截
    assert.throws(() => qb.delete('users').toSQL(), /必须显式指定 \.where\(\)/);
    console.log('无 WHERE 的 DELETE 已被安全护栏成功拦截！');

    console.log('\n=== 实验 5：UPDATE 与 DELETE 验证 ===');
    const updateQuery = qb
      .update('users')
      .set({ age: 23, role: 'editor' })
      .where(eq('username', 'bob'));
    console.log('UPDATE SQL:', updateQuery.toSQL());
    assert.equal(updateQuery.run().changes, 1);

    const updatedBob = qb.select('username', 'age', 'role').from('users').where(eq('username', 'bob')).get();
    console.log('更新后的 bob:', updatedBob);
    assert.equal(updatedBob.age, 23);
    assert.equal(updatedBob.role, 'editor');

    const deleteQuery = qb.delete('posts').where(eq('published', 0));
    console.log('DELETE SQL:', deleteQuery.toSQL());
    assert.equal(deleteQuery.run().changes, 1);

    console.log('\n全部 Query Builder 实验校验通过！');
  } finally {
    rawDb.close();
  }
}

main();

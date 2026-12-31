/**
 * 01-schema-and-indexes.js
 * 实验目标（使用 Node.js 内置 node:sqlite 内存数据库，零外部依赖）：
 *   1. 关系型表结构设计（3NF 范式拆分 + 订单快照合理反范式 + 外键/CHECK/UNIQUE 约束）
 *   2. 踩坑复现：对比原生 SQLite 关闭外键检查（foreign_keys = OFF）与显式开启（ON）的行为差异
 *   3. 批量插入 50,000 条订单后，用 EXPLAIN QUERY PLAN 对比：
 *      - 无索引全表扫描（SCAN）
 *      - 复合索引 (user_id, status, created_at) 精确/范围查找（SEARCH）
 *      - 覆盖索引（USING COVERING INDEX，省掉回表）
 *      - 违反最左前缀、对索引列包函数、前导通配符 LIKE '%...' 导致的索引失效
 *
 * 运行：node 04-database-and-cache/01-relational-databases/01-schema-and-indexes.js
 */

'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { DatabaseSync } = require('node:sqlite');

function formatPlan(db, sql, params = []) {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params);
  return rows.map((r) => r.detail).join(' | ');
}

function measureQuery(label, db, sql, params = [], repeat = 20) {
  const plan = formatPlan(db, sql, params);
  const stmt = db.prepare(sql);
  // 预热一次，减少首次语句缓存开销对耗时的干扰
  const sample = stmt.all(...params);
  const start = performance.now();
  for (let i = 0; i < repeat; i++) {
    stmt.all(...params);
  }
  const avgMs = ((performance.now() - start) / repeat).toFixed(3);
  console.log(`\n[${label}]`);
  console.log(`  SQL : ${sql}`);
  console.log(`  PLAN: ${plan}`);
  console.log(`  命中: ${sample.length} 行 | 平均耗时(${repeat}次): ${avgMs} ms`);
  return { plan, count: sample.length, avgMs: Number(avgMs) };
}

function main() {
  const db = new DatabaseSync(':memory:');

  try {
    console.log('=== 实验 1：表设计、外键约束与 3NF 关联查询 ===');

    // 注意：原生 SQLite C API / CLI 默认 foreign_keys = 0（关闭），
    // 而 Node.js 内置 node:sqlite 贴心地默认帮我们开启了 foreign_keys = 1！
    const fkDefault = db.prepare('PRAGMA foreign_keys').get();
    console.log('node:sqlite 默认 PRAGMA foreign_keys =', fkDefault.foreign_keys);

    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        price_cents INTEGER NOT NULL CHECK (price_cents > 0)
      );

      CREATE TABLE orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_no TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled')),
        total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      -- 订单明细表：把商品从 orders 拆出来满足 3NF，
      -- 但 unit_price_cents 是“下单瞬间价格快照”，属于业务上必须的合理反范式！
      CREATE TABLE order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
      );
    `);

    // 刻意关掉外键检查，复现“原生 SQLite 默认行为 / 忘开外键”的坑：
    // 此时插一条 user_id = 99999 的孤儿订单居然毫无报错！
    db.exec('PRAGMA foreign_keys = OFF;');
    db.prepare(
      `INSERT INTO orders (order_no, user_id, status, total_cents, created_at)
       VALUES ('ORD-ORPHAN', 99999, 'pending', 100, '2026-12-01T00:00:00Z')`
    ).run();
    console.log('PRAGMA foreign_keys = OFF 时：孤儿订单(user_id=99999)竟然插入成功了！（大坑）');
    // 清理掉孤儿数据，然后显式重新开启外键检查
    db.exec(`DELETE FROM orders WHERE order_no = 'ORD-ORPHAN';`);
    db.exec('PRAGMA foreign_keys = ON;');

    const fkAfter = db.prepare('PRAGMA foreign_keys').get();
    assert.equal(fkAfter.foreign_keys, 1);

    // 再次尝试插入孤儿订单，此时应该立刻被外键约束拦截
    let fkBlocked = false;
    try {
      db.prepare(
        `INSERT INTO orders (order_no, user_id, status, total_cents, created_at)
         VALUES ('ORD-ORPHAN-2', 99999, 'pending', 100, '2026-12-01T00:00:00Z')`
      ).run();
    } catch (err) {
      fkBlocked = true;
      console.log('开启外键后成功拦截孤儿订单:', err.message);
    }
    assert.equal(fkBlocked, true, '开启 foreign_keys 后必须拦截不存在的 user_id');

    // 插入正常基础数据
    const insertUser = db.prepare(
      'INSERT INTO users (email, name, created_at) VALUES (?, ?, ?)'
    );
    const userIds = [];
    for (let i = 1; i <= 50; i++) {
      const info = insertUser.run(`user${i}@example.com`, `用户${i}`, '2026-01-01T00:00:00Z');
      userIds.push(Number(info.lastInsertRowid));
    }

    const insertProduct = db.prepare(
      'INSERT INTO products (sku, title, price_cents) VALUES (?, ?, ?)'
    );
    const bookId = Number(insertProduct.run('SKU-BOOK', 'Node.js 实战', 6900).lastInsertRowid);
    const mugId = Number(insertProduct.run('SKU-MUG', '极客马克杯', 3900).lastInsertRowid);

    // 演示商品涨价不影响历史订单快照
    const firstOrderId = Number(
      db
        .prepare(
          `INSERT INTO orders (order_no, user_id, status, total_cents, created_at)
           VALUES ('ORD-SAMPLE-1', ?, 'paid', 17700, '2026-12-10T10:00:00Z')`
        )
        .run(userIds[0]).lastInsertRowid
    );
    const insertItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents)
       VALUES (?, ?, ?, ?)`
    );
    insertItem.run(firstOrderId, bookId, 2, 6900);
    insertItem.run(firstOrderId, mugId, 1, 3900);

    // 商品涨价到 9900 分
    db.prepare('UPDATE products SET price_cents = 9900 WHERE id = ?').run(bookId);

    const joinRow = db
      .prepare(`
        SELECT o.order_no,
               u.name AS buyer,
               COUNT(oi.id) AS item_lines,
               SUM(oi.quantity * oi.unit_price_cents) AS snapshot_total_cents,
               SUM(oi.quantity * p.price_cents) AS current_catalog_total_cents
        FROM orders o
        JOIN users u ON u.id = o.user_id
        JOIN order_items oi ON oi.order_id = o.id
        JOIN products p ON p.id = oi.product_id
        WHERE o.id = ?
        GROUP BY o.id
      `)
      .get(firstOrderId);
    console.log('3NF JOIN + 价格快照核对:', joinRow);
    assert.equal(joinRow.snapshot_total_cents, 17700);
    assert.equal(joinRow.current_catalog_total_cents, 23700);

    console.log('\n=== 实验 2：50,000 条订单下的索引优化与 EXPLAIN QUERY PLAN ===');
    // 批量写入一定要包在事务里！否则每条 INSERT 都会单独刷盘提交，慢几十倍
    const insertOrder = db.prepare(
      `INSERT INTO orders (order_no, user_id, status, total_cents, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    const statuses = ['paid', 'pending', 'cancelled'];
    const seedStart = performance.now();
    db.exec('BEGIN;');
    for (let i = 1; i <= 50000; i++) {
      const uid = userIds[i % userIds.length];
      // 用不同步长的质数/批号打散，确保每个用户都均匀分布各种状态和月份
      const batch = Math.floor(i / userIds.length);
      const status = statuses[(i + batch) % statuses.length];
      const month = ((i + batch * 5) % 12) + 1;
      const day = (i % 28) + 1;
      const createdAt = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T12:00:00Z`;
      insertOrder.run(`ORD-${String(i).padStart(6, '0')}`, uid, status, 1000 + (i % 5000), createdAt);
    }
    db.exec('COMMIT;');
    console.log(`已在一个事务内批量写入 50,000 条订单，耗时 ${(performance.now() - seedStart).toFixed(1)} ms`);

    const targetSql = `
      SELECT id, order_no, total_cents
      FROM orders
      WHERE user_id = ? AND status = ? AND created_at >= ?
    `;
    const targetParams = [7, 'paid', '2026-10-01T00:00:00Z'];

    // (A) 没有任何二级索引：只能全表扫描 SCAN orders
    const noIdx = measureQuery('无索引（全表扫描）', db, targetSql, targetParams);
    assert.match(noIdx.plan, /SCAN orders/);

    // (B) 创建复合索引：注意列顺序 (user_id, status, created_at)
    //     设计口诀：等值查询列放前面，范围查询列放最后！
    db.exec(`
      CREATE INDEX idx_orders_user_status_created
      ON orders(user_id, status, created_at);
    `);

    const withIdx = measureQuery('有复合索引（等值+范围）', db, targetSql, targetParams);
    assert.match(withIdx.plan, /SEARCH orders USING INDEX idx_orders_user_status_created/);
    assert.ok(withIdx.count > 0, '测试查询应命中真实数据行');
    assert.equal(withIdx.count, noIdx.count, '加索引后查询结果行数必须完全一致');

    // (C) 覆盖索引：SELECT 的列全部都在索引内，无需“回表”查整行
    //     注：MySQL InnoDB 回表是回聚簇索引主键 B+Tree，PG 则是回堆表 Heap
    const coveringSql = `
      SELECT user_id, status, created_at
      FROM orders
      WHERE user_id = ? AND status = ? AND created_at >= ?
    `;
    const covering = measureQuery('覆盖索引（免回表）', db, coveringSql, targetParams);
    assert.match(covering.plan, /USING COVERING INDEX idx_orders_user_status_created/);

    // (D) 索引失效案例 1：违反最左前缀（跳过 user_id，只查 status）
    const skipLeftSql = `SELECT id, order_no FROM orders WHERE status = ?`;
    const skipLeft = measureQuery('失效案例1：违反最左前缀', db, skipLeftSql, ['paid']);
    assert.match(skipLeft.plan, /SCAN orders/);

    // (E) 索引失效案例 2：对索引列包函数 LOWER(status)
    const funcSql = `
      SELECT id, order_no FROM orders
      WHERE user_id = ? AND LOWER(status) = ?
    `;
    const funcPlan = formatPlan(db, funcSql, [7, 'paid']);
    console.log('\n[失效案例2：对索引列套函数 LOWER(status)]');
    console.log('  SQL :', funcSql.trim().replace(/\s+/g, ' '));
    console.log('  PLAN:', funcPlan);
    console.log('  说明: 即使走了 user_id，status 条件上的 LOWER() 也无法再直接二分定位索引键值');

    // (F) 索引失效案例 3：前导通配符 LIKE '%0009' vs 前缀范围查询（order_no 自带 UNIQUE 索引）
    //     踩坑点：SQLite 默认 LIKE 大小写不敏感，除非开启 case_sensitive_like 或用范围/GLOB，
    //     否则普通 BINARY 索引也做不了 LIKE 前缀二分！
    const prefixRange = measureQuery(
      '前缀范围查询（可走 UNIQUE 索引二分）',
      db,
      `SELECT id, order_no FROM orders WHERE order_no >= ? AND order_no < ?`,
      ['ORD-0009', 'ORD-0010']
    );
    assert.match(prefixRange.plan, /SEARCH orders USING (?:COVERING )?INDEX sqlite_autoindex_orders_1/);

    const likeLeadingWildcard = measureQuery(
      '失效案例3：前导通配符 LIKE',
      db,
      `SELECT id, order_no FROM orders WHERE order_no LIKE ?`,
      ['%0009']
    );
    assert.match(likeLeadingWildcard.plan, /SCAN orders/);
    console.log(`\n小结对比: 前缀范围查询耗时 ${prefixRange.avgMs} ms vs 前导 % LIKE 耗时 ${likeLeadingWildcard.avgMs} ms`);

    console.log('\n全部关系型设计与索引实验验证通过！');
  } finally {
    // 养成好习惯：无论是否抛错，都在 finally 中关闭数据库连接
    db.close();
  }
}

main();

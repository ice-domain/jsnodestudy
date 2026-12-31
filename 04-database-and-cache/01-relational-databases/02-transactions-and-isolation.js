/**
 * 02-transactions-and-isolation.js
 * 实验目标：
 *   1. 使用 node:sqlite 真实演示 ACID 事务（BEGIN / COMMIT / ROLLBACK）与 CHECK 约束守恒
 *   2. 使用纯 JS 实现“多版本快照并发模拟器”，把四大隔离级别下的三大读问题跑出来：
 *      - 脏读（Dirty Read）
 *      - 不可重复读（Non-Repeatable Read）
 *      - 幻读（Phantom Read）
 *      并说明 PostgreSQL（默认 RC）与 MySQL InnoDB（默认 RR + Next-Key Lock）的真实差异
 *
 * 运行：node 04-database-and-cache/01-relational-databases/02-transactions-and-isolation.js
 */

'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

/* -------------------- 实验 1：真实 ACID 事务与回滚 -------------------- */

function runAcidTransferDemo() {
  console.log('=== 实验 1：真实 SQLite 事务（ACID 原子性与一致性） ===');
  const db = new DatabaseSync(':memory:');

  try {
    db.exec(`
      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY,
        owner TEXT NOT NULL UNIQUE,
        balance INTEGER NOT NULL CHECK (balance >= 0)
      );
      INSERT INTO accounts (id, owner, balance) VALUES (1, 'alice', 1000), (2, 'bob', 500);
    `);

    const getTotal = () => db.prepare('SELECT SUM(balance) AS total FROM accounts').get().total;
    const printBalances = (tag) => {
      const rows = db.prepare('SELECT owner, balance FROM accounts ORDER BY id').all();
      console.log(`  [${tag}]`, rows.map((r) => `${r.owner}=${r.balance}`).join(', '), `| 总额=${getTotal()}`);
    };

    // 封装一个带自动 ROLLBACK 的事务助手（生产里经常这样防止半截子提交）
    function transfer(fromOwner, toOwner, amount, injectError = false) {
      db.exec('BEGIN;');
      try {
        // 先扣钱，再加钱；如果扣完余额 < 0，CHECK 约束会直接抛异常触发回滚
        db.prepare('UPDATE accounts SET balance = balance - ? WHERE owner = ?').run(amount, fromOwner);
        if (injectError) {
          throw new Error('模拟转账中途网络抖动/服务崩溃');
        }
        db.prepare('UPDATE accounts SET balance = balance + ? WHERE owner = ?').run(amount, toOwner);
        db.exec('COMMIT;');
      } catch (err) {
        // 踩坑点：catch 里千万别忘了 ROLLBACK，否则连接会一直停留在未关闭事务里锁表！
        db.exec('ROLLBACK;');
        throw err;
      }
    }

    printBalances('初始');

    // (1) 正常转账 200
    transfer('alice', 'bob', 200);
    printBalances('正常转账200后');
    assert.equal(getTotal(), 1500);

    // (2) 中途故障：alice 扣完款后抛错，整笔事务回滚
    try {
      transfer('alice', 'bob', 300, true);
    } catch (err) {
      console.log('  捕获异常并已 ROLLBACK:', err.message);
    }
    printBalances('故障回滚后');
    assert.equal(getTotal(), 1500);
    assert.equal(db.prepare('SELECT balance FROM accounts WHERE owner = ?').get('alice').balance, 800);

    // (3) 透支转账：触发 CHECK (balance >= 0) 约束并回滚
    try {
      transfer('alice', 'bob', 9999);
    } catch (err) {
      console.log('  约束拦截并已 ROLLBACK:', err.message);
    }
    printBalances('透支拦截后');
    assert.equal(getTotal(), 1500);
    console.log('  验证通过：无论中途崩掉还是违背约束，总金额始终守恒为 1500！');
  } finally {
    db.close();
  }
}

/* -------------------- 实验 2：四大隔离级别并发异常模拟器 -------------------- */

/**
 * 为什么用模拟器？
 *   SQLite 本身是单写串行化模型，不像 PostgreSQL / MySQL 可以开两条连接演示 RU/RC 的脏读或不可重复读。
 *   所以这里写一个极简 MVCC（版本链 + 事务快照）模拟器，只为了直观复现三大读问题。
 */
class MiniMvccDatabase {
  constructor(isolationLevel) {
    this.isolationLevel = isolationLevel;
    this.nextTxId = 1;
    // rows: Map<rowId, Array<{ txId, committed, deleted, data }>>
    this.rows = new Map();
    this.committedTxIds = new Set();
    this.activeTxs = new Map();
  }

  seed(rowId, data) {
    this.rows.set(rowId, [{ txId: 0, committed: true, deleted: false, data: { ...data } }]);
    this.committedTxIds.add(0);
  }

  begin() {
    const txId = this.nextTxId++;
    const tx = {
      id: txId,
      isolation: this.isolationLevel,
      // 快照：记录开启事务瞬间已经提交的事务集合（用于 REPEATABLE READ / SERIALIZABLE）
      snapshotCommitted: new Set(this.committedTxIds),
      writeSet: [],
      // 记录本事务曾经按条件扫描过的结果 ID，用来模拟 SERIALIZABLE 范围校验
      rangePredicates: [],
    };
    this.activeTxs.set(txId, tx);
    return tx;
  }

  _isVersionVisible(tx, ver) {
    // 自己写的版本永远可见
    if (ver.txId === tx.id) return true;
    // 踩坑重点：READ UNCOMMITTED 连别人“未提交”的修改都能看见 → 脏读的根源！
    if (tx.isolation === 'READ UNCOMMITTED') return true;
    // READ COMMITTED：只能看见“此刻已经提交”的最新版本（每次查询都重新看一遍）
    if (tx.isolation === 'READ COMMITTED') return ver.committed;
    // REPEATABLE READ / SERIALIZABLE：只能看见“事务开始瞬间就已经提交”的版本（固定 Read View）
    return ver.committed && tx.snapshotCommitted.has(ver.txId);
  }

  readRow(tx, rowId) {
    const chain = this.rows.get(rowId);
    if (!chain) return null;
    for (let i = chain.length - 1; i >= 0; i--) {
      if (this._isVersionVisible(tx, chain[i])) {
        return chain[i].deleted ? null : { ...chain[i].data };
      }
    }
    return null;
  }

  scanCount(tx, predicate, predicateName) {
    let count = 0;
    for (const [rowId] of this.rows.entries()) {
      const row = this.readRow(tx, rowId);
      if (row && predicate(row)) count++;
    }
    if (tx.isolation === 'SERIALIZABLE') {
      tx.rangePredicates.push({ predicate, predicateName, count });
    }
    return count;
  }

  insertRow(tx, rowId, data) {
    const ver = { txId: tx.id, committed: false, deleted: false, data: { ...data } };
    if (!this.rows.has(rowId)) this.rows.set(rowId, []);
    this.rows.get(rowId).push(ver);
    tx.writeSet.push({ rowId, ver });
  }

  updateRow(tx, rowId, patch) {
    const current = this.readRow(tx, rowId);
    if (!current) throw new Error(`行不存在: ${rowId}`);
    const ver = { txId: tx.id, committed: false, deleted: false, data: { ...current, ...patch } };
    this.rows.get(rowId).push(ver);
    tx.writeSet.push({ rowId, ver });
  }

  commit(tx) {
    // 模拟 SERIALIZABLE（SSI / 范围锁效果）：提交前检查其他并行提交是否破坏了之前的范围读取
    if (tx.isolation === 'SERIALIZABLE' && tx.rangePredicates.length > 0) {
      for (const check of tx.rangePredicates) {
        let nowCount = 0;
        for (const [, chain] of this.rows.entries()) {
          const latestCommitted = [...chain].reverse().find((v) => v.committed || v.txId === tx.id);
          if (latestCommitted && !latestCommitted.deleted && check.predicate(latestCommitted.data)) {
            nowCount++;
          }
        }
        if (nowCount !== check.count) {
          this.rollback(tx);
          throw new Error(`SERIALIZATION_FAILURE: 范围条件 [${check.predicateName}] 发生并发幻影写入`);
        }
      }
    }

    for (const { ver } of tx.writeSet) {
      ver.committed = true;
    }
    this.committedTxIds.add(tx.id);
    this.activeTxs.delete(tx.id);
  }

  rollback(tx) {
    for (const { rowId, ver } of tx.writeSet) {
      const chain = this.rows.get(rowId);
      const idx = chain.indexOf(ver);
      if (idx !== -1) chain.splice(idx, 1);
    }
    this.activeTxs.delete(tx.id);
  }
}

function testDirtyRead(level) {
  const db = new MiniMvccDatabase(level);
  db.seed('acct:1', { owner: 'alice', balance: 100 });

  const t1 = db.begin();
  const t2 = db.begin();

  // T2 把余额改成 999，但还没提交！
  db.updateRow(t2, 'acct:1', { balance: 999 });
  // T1 此时去读
  const seen = db.readRow(t1, 'acct:1').balance;
  // T2 随后回滚了！999 从未真正生效过
  db.rollback(t2);
  db.commit(t1);

  return seen === 999; // 读到了未提交并回滚的 999 → 发生脏读
}

function testNonRepeatableRead(level) {
  const db = new MiniMvccDatabase(level);
  db.seed('acct:1', { owner: 'alice', balance: 100 });

  const t1 = db.begin();
  const firstRead = db.readRow(t1, 'acct:1').balance;

  // 中间 T2 修改并正式提交
  const t2 = db.begin();
  db.updateRow(t2, 'acct:1', { balance: 500 });
  db.commit(t2);

  const secondRead = db.readRow(t1, 'acct:1').balance;
  db.commit(t1);

  return firstRead !== secondRead;
}

function testPhantomRead(level) {
  const db = new MiniMvccDatabase(level);
  db.seed('ord:1', { amount: 200 });

  const t1 = db.begin();
  const bigOrder = (row) => row.amount >= 100;
  const count1 = db.scanCount(t1, bigOrder, 'amount >= 100');

  // 中间 T2 新插入一条符合范围条件的订单并提交
  const t2 = db.begin();
  db.insertRow(t2, 'ord:2', { amount: 300 });
  db.commit(t2);

  if (level === 'SERIALIZABLE') {
    // SERIALIZABLE 提交时会检测到并发范围冲突并回滚重试，不会悄悄接受幻影结果
    let conflict = false;
    try {
      db.commit(t1);
    } catch (err) {
      conflict = /SERIALIZATION_FAILURE/.test(err.message);
    }
    return { phantom: false, serializableConflict: conflict };
  }

  const count2 = db.scanCount(t1, bigOrder, 'amount >= 100');
  db.commit(t1);
  return { phantom: count1 !== count2, serializableConflict: false };
}

function runIsolationMatrix() {
  console.log('\n=== 实验 2：四大隔离级别并发读异常模拟对比 ===');
  const levels = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];

  console.log(
    `${'隔离级别'.padEnd(18)} | ${'脏读'.padEnd(6)} | ${'不可重复读'.padEnd(10)} | ${'快照读幻读'.padEnd(10)} | 备注`
  );
  console.log('-'.repeat(82));

  for (const level of levels) {
    const dirty = testDirtyRead(level);
    const nonRepeatable = testNonRepeatableRead(level);
    const phantomRes = testPhantomRead(level);

    let note = '';
    if (level === 'READ COMMITTED') note = 'PostgreSQL 默认';
    if (level === 'REPEATABLE READ') note = 'MySQL InnoDB 默认(当前读靠 Next-Key 锁防幻读)';
    if (level === 'SERIALIZABLE') note = phantomRes.serializableConflict ? '检测冲突并回滚重试' : '';

    console.log(
      `${level.padEnd(18)} | ${(dirty ? '发生!' : '避免').padEnd(6)} | ${(nonRepeatable ? '发生!' : '避免').padEnd(10)} | ${(phantomRes.phantom ? '发生!' : '避免').padEnd(10)} | ${note}`
    );

    // 关键结论断言
    if (level === 'READ UNCOMMITTED') {
      assert.equal(dirty, true);
      assert.equal(nonRepeatable, true);
      assert.equal(phantomRes.phantom, true);
    } else if (level === 'READ COMMITTED') {
      assert.equal(dirty, false);
      assert.equal(nonRepeatable, true);
      assert.equal(phantomRes.phantom, true);
    } else if (level === 'REPEATABLE READ') {
      assert.equal(dirty, false);
      assert.equal(nonRepeatable, false);
      assert.equal(phantomRes.phantom, false); // 纯 MVCC 快照读看不到新插入行
    } else if (level === 'SERIALIZABLE') {
      assert.equal(dirty, false);
      assert.equal(nonRepeatable, false);
      assert.equal(phantomRes.phantom, false);
      assert.equal(phantomRes.serializableConflict, true);
    }
  }

  console.log('\n提醒：SQL-92 标准里 REPEATABLE READ 理论允许幻读；');
  console.log('      纯 MVCC 快照读能防住读幻影，但“读-判断-写”业务仍需加锁(FOR UPDATE)防写偏斜。');
  console.log('全部事务与隔离级别实验验证通过！');
}

runAcidTransferDemo();
runIsolationMatrix();

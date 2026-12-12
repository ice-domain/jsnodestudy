/**
 * 实验 2：手写一个遵循 Promises/A+ 核心规范的 MyPromise
 * 运行方式：node 01-javascript-core/05-async-and-promises/02-mini-promise-aplus.js
 */

'use strict';

const PENDING = 'pending';
const FULFILLED = 'fulfilled';
const REJECTED = 'rejected';

/**
 * Promises/A+ 核心过程：解析 then 回调的返回值 x，并决定 promise2 的最终状态
 * 为什么要写这么细？因为 x 可能是普通值、另一个 MyPromise、第三方库 Promise（thenable），甚至是 promise2 自己！
 */
function resolvePromise(promise2, x, resolve, reject) {
  // 1. 防止自己等自己造成的死循环（规范 2.3.1）
  if (promise2 === x) {
    return reject(new TypeError('Chaining cycle detected for promise #<MyPromise>'));
  }

  // 2. 如果 x 是对象或函数，才有可能是个 thenable（带有 .then 方法）
  if (x !== null && (typeof x === 'object' || typeof x === 'function')) {
    // 踩过的坑：恶意或低质量第三方 thenable 可能同时调用 resolve 和 reject，必须用 called 锁死只认第一次！
    let called = false;
    try {
      const then = x.then;
      if (typeof then === 'function') {
        then.call(
          x,
          (y) => {
            if (called) return;
            called = true;
            // y 可能还是一个嵌套 Promise，所以要递归拆包直到拿到普通值
            resolvePromise(promise2, y, resolve, reject);
          },
          (r) => {
            if (called) return;
            called = true;
            reject(r);
          }
        );
      } else {
        // 普通对象或函数，直接成功兑现
        resolve(x);
      }
    } catch (err) {
      if (called) return;
      called = true;
      reject(err);
    }
  } else {
    // 3. 原始值（数字、字符串、undefined 等）直接 resolve
    resolve(x);
  }
}

class MyPromise {
  constructor(executor) {
    this.state = PENDING;
    this.value = undefined;
    this.reason = undefined;
    // 支持同一个 Promise 多次调用 .then()，所以回调必须存成数组队列
    this.onFulfilledCallbacks = [];
    this.onRejectedCallbacks = [];

    const resolve = (value) => {
      // 如果传给 resolve 的本身就是个 Promise，需要等它落定（简化：若是 MyPromise 实例则衔接）
      if (value instanceof MyPromise) {
        return value.then(resolve, reject);
      }
      // 状态只能从 pending 迁移一次，之后调用全部忽略
      if (this.state !== PENDING) return;
      this.state = FULFILLED;
      this.value = value;
      this.onFulfilledCallbacks.forEach((fn) => fn());
    };

    const reject = (reason) => {
      if (this.state !== PENDING) return;
      this.state = REJECTED;
      this.reason = reason;
      this.onRejectedCallbacks.forEach((fn) => fn());
    };

    // executor 执行期间抛出的同步错误，应当自动转为 rejected 状态
    try {
      executor(resolve, reject);
    } catch (err) {
      reject(err);
    }
  }

  then(onFulfilled, onRejected) {
    // 值穿透关键：如果没传回调（或传了非函数），就把值或错误原封不动往下一棒传
    const realOnFulfilled = typeof onFulfilled === 'function' ? onFulfilled : (v) => v;
    const realOnRejected =
      typeof onRejected === 'function'
        ? onRejected
        : (err) => {
            throw err;
          };

    // 每次调用 .then() 必须返回一个全新的 MyPromise 实例以支持链式调用
    const promise2 = new MyPromise((resolve, reject) => {
      const runFulfilled = () => {
        // 规范 2.2.4：onFulfilled / onRejected 必须在当前调用栈清空后异步执行（使用微任务）
        queueMicrotask(() => {
          try {
            const x = realOnFulfilled(this.value);
            resolvePromise(promise2, x, resolve, reject);
          } catch (err) {
            reject(err);
          }
        });
      };

      const runRejected = () => {
        queueMicrotask(() => {
          try {
            const x = realOnRejected(this.reason);
            resolvePromise(promise2, x, resolve, reject);
          } catch (err) {
            reject(err);
          }
        });
      };

      if (this.state === FULFILLED) {
        runFulfilled();
      } else if (this.state === REJECTED) {
        runRejected();
      } else {
        // 还在 pending 时，先把任务存起来，等未来 resolve/reject 时依次触发
        this.onFulfilledCallbacks.push(runFulfilled);
        this.onRejectedCallbacks.push(runRejected);
      }
    });

    return promise2;
  }

  catch(onRejected) {
    return this.then(undefined, onRejected);
  }

  finally(callback) {
    // finally 不管成功失败都会执行，而且会把原 Promise 的值或错误继续往下透传
    return this.then(
      (value) => MyPromise.resolve(callback()).then(() => value),
      (reason) =>
        MyPromise.resolve(callback()).then(() => {
          throw reason;
        })
    );
  }

  static resolve(value) {
    if (value instanceof MyPromise) return value;
    return new MyPromise((resolve) => resolve(value));
  }

  static reject(reason) {
    return new MyPromise((_, reject) => reject(reason));
  }

  static all(iterable) {
    return new MyPromise((resolve, reject) => {
      const items = Array.from(iterable);
      if (items.length === 0) return resolve([]);

      const results = new Array(items.length);
      let completed = 0;

      items.forEach((item, index) => {
        MyPromise.resolve(item).then(
          (val) => {
            results[index] = val; // 按原始索引写入，不能用 push，否则顺序会乱！
            completed += 1;
            if (completed === items.length) {
              resolve(results);
            }
          },
          (err) => {
            reject(err);
          }
        );
      });
    });
  }
}

// =========================================================================
// 全面验证 MyPromise 的各项核心特性
// =========================================================================
async function runTests() {
  console.log('=== 1. 验证执行器同步执行 & then 回调异步微任务特性 ===');
  const logs = [];
  const p1 = new MyPromise((resolve) => {
    logs.push('1. executor 同步执行');
    resolve('成功值');
    resolve('第二次 resolve 应被忽略');
  });
  p1.then((val) => {
    logs.push(`3. then 微任务执行，拿到: ${val}`);
    console.log(logs.join(' -> '));
  });
  logs.push('2. 主线程同步代码继续');

  // 借助原生 await 等待上面的微任务队列以及后续实验顺序输出
  await new Promise((r) => setTimeout(r, 20));

  console.log('\n=== 2. 验证链式拆包、值穿透与 catch 错误恢复 ===');
  await new MyPromise((resolve) => {
    setTimeout(() => resolve(10), 15);
  })
    .then((n) => n * 2)
    .then('这里传了非函数，应该触发值穿透')
    .then((n) => {
      // 返回一个新的嵌套 MyPromise，验证 resolvePromise 拆包
      return new MyPromise((resolve) => setTimeout(() => resolve(n + 5), 10));
    })
    .then((n) => {
      console.log('链式拆包结果 (期望 25):', n);
      throw new Error('中途故意抛出异常');
    })
    .catch((err) => {
      console.log('catch 接住异常并恢复:', err.message);
      return '恢复后的默认值';
    })
    .finally(() => {
      console.log('finally 清理逻辑已执行');
    })
    .then((finalVal) => {
      console.log('finally 之后依然拿到透传值:', finalVal);
    });

  console.log('\n=== 3. 验证循环引用保护 (promise2 === x) 与 MyPromise.all ===');
  const selfCyclePromise = MyPromise.resolve(1).then(() => selfCyclePromise);
  await selfCyclePromise.catch((err) => {
    console.log('成功拦截循环引用:', err.name, '-', err.message);
  });

  const allRes = await MyPromise.all([
    new MyPromise((r) => setTimeout(() => r('慢任务1'), 25)),
    '普通同步值2',
    new MyPromise((r) => setTimeout(() => r('快任务3'), 5)),
  ]);
  console.log('MyPromise.all 保持原始顺序:', allRes);
}

runTests().catch((err) => {
  console.error('测试失败:', err);
  process.exitCode = 1;
});

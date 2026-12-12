/**
 * 实验 1：异步进化论（回调地狱 -> Promise 链与组合方法 -> Generator 模拟 async/await 协程）
 * 运行方式：node 01-javascript-core/05-async-and-promises/01-callback-to-promise.js
 */

'use strict';

// 模拟异步工具函数：用极短延迟保证脚本演示清晰且快速退出
function delay(ms, value, shouldFail = false) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (shouldFail) {
        reject(new Error(`操作失败: ${value}`));
        return;
      }
      resolve(value);
    }, ms);
  });
}

// =========================================================================
// 1. 回调风格 vs Promise 链式调用
// =========================================================================
function fetchUserCb(userId, cb) {
  setTimeout(() => cb(null, { id: userId, name: '初学者小李' }), 15);
}

function fetchOrdersCb(user, cb) {
  setTimeout(() => cb(null, [`${user.name}的订单#101`, `${user.name}的订单#102`]), 15);
}

function fetchOrderDetailCb(orderId, cb) {
  setTimeout(() => cb(null, { orderId, price: 99 }), 15);
}

function demoCallbackHell() {
  return new Promise((done) => {
    console.log('=== 1. 回调地狱 vs Promise 链式拉直 ===');
    // 传统错误优先回调 (Error-First Callback)：每层都要判断 err，嵌套往右长
    fetchUserCb(1, (err1, user) => {
      if (err1) return console.error(err1);
      fetchOrdersCb(user, (err2, orders) => {
        if (err2) return console.error(err2);
        fetchOrderDetailCb(orders[0], (err3, detail) => {
          if (err3) return console.error(err3);
          console.log('[回调结果]', detail);
          done();
        });
      });
    });
  });
}

function demoPromiseChain() {
  const fetchUser = (id) => delay(15, { id, name: '初学者小李' });
  const fetchOrders = (user) => delay(15, [`${user.name}的订单#101`]);
  const fetchDetail = (orderId) => delay(15, { orderId, price: 99 });

  return fetchUser(1)
    .then((user) => fetchOrders(user))
    .then((orders) => fetchDetail(orders[0]))
    .then((detail) => {
      console.log('[Promise 链结果]', detail);
      // 故意抛出异常，验证异常会跳过中间步骤直接冒泡到最后的 .catch()
      throw new Error('模拟最后一步校验失败');
    })
    .then(() => {
      console.log('这行不会执行');
    })
    .catch((err) => {
      console.log('[Promise 统一捕获错误]', err.message);
    });
}

// =========================================================================
// 2. Promise 并发组合 API 对比 (all / allSettled / race / any)
// =========================================================================
async function demoCombinators() {
  console.log('\n=== 2. Promise 四大并发组合方法对比 ===');

  const fastOk = delay(10, '任务A成功');
  const slowOk = delay(30, '任务B成功');
  const midFail = delay(20, '任务C超时', true);

  // Promise.all：全成功才成功；只要有一个 reject，立刻整体 reject
  try {
    await Promise.all([fastOk, slowOk, midFail]);
  } catch (err) {
    console.log('Promise.all 结果 (一败俱败):', err.message);
  }

  // Promise.allSettled：等所有任务都结束，逐个报告 status 是 fulfilled 还是 rejected
  const settled = await Promise.allSettled([
    delay(10, '成功1'),
    delay(15, '失败2', true),
  ]);
  console.log(
    'Promise.allSettled 结果:',
    settled.map((item) =>
      item.status === 'fulfilled' ? `成功:${item.value}` : `失败:${item.reason.message}`
    )
  );

  // Promise.race：谁先落定就用谁（常见于给请求加超时限制）
  try {
    await Promise.race([
      delay(40, '慢接口返回'),
      delay(10, '20ms 超时阈值', true),
    ]);
  } catch (err) {
    console.log('Promise.race 超时拦截:', err.message);
  }

  // Promise.any：谁先“成功”就用谁；只有全部都失败才抛出 AggregateError
  const firstWinner = await Promise.any([
    delay(10, '节点1挂了', true),
    delay(25, '节点2正常返回'),
    delay(40, '节点3正常返回'),
  ]);
  console.log('Promise.any 首个成功节点:', firstWinner);
}

// =========================================================================
// 3. 揭秘 async/await：用 Generator + 自动执行器模拟协程
// =========================================================================
// 为什么 async/await 能暂停函数执行？底层本质就是 Generator 的 yield + Promise 递归接力！
function runCoroutine(generatorFn) {
  return function (...args) {
    const gen = generatorFn(...args);

    return new Promise((resolve, reject) => {
      function step(nextMethod, arg) {
        let result;
        try {
          // 恢复执行，直到遇到下一个 yield 或 return
          result = gen[nextMethod](arg);
        } catch (err) {
          return reject(err);
        }

        const { value, done } = result;
        if (done) {
          // 生成器执行完毕，把最终返回值包成 Promise 兑现
          return resolve(value);
        }

        // 把 yield 出来的东西包成 Promise，等它出结果后再通过 gen.next(val) 喂回函数内部
        Promise.resolve(value).then(
          (val) => step('next', val),
          (err) => step('throw', err)
        );
      }

      step('next');
    });
  };
}

const mockAsyncTask = runCoroutine(function* (userId) {
  console.log('\n=== 3. Generator 自动执行器模拟 async/await 协程 ===');
  const user = yield delay(15, `User-${userId}`);
  console.log('协程第 1 步恢复，拿到 user =', user);

  try {
    yield delay(15, '权限接口', true);
  } catch (err) {
    // 注意这里！gen.throw(err) 把异步错误精准抛进了生成器内部的 try/catch 里
    console.log('协程内部 try/catch 捕获到异步报错:', err.message);
  }

  const profile = yield delay(15, `${user} 的个人资料`);
  return `最终汇总 -> ${profile}`;
});

// =========================================================================
// 4. 初学者高频踩坑：forEach 里写 async + try/catch 漏写 await
// =========================================================================
async function demoPitfalls() {
  console.log('\n=== 4. 常见踩坑对比 ===');

  // 踩坑 A：forEach 不会等待 async 回调，应该用 for...of（串行）或 Promise.all（并发）
  const items = [1, 2, 3];
  const orderLog = [];
  for (const n of items) {
    const res = await delay(10, `任务${n}`);
    orderLog.push(res);
  }
  console.log('for...of 严格串行完成:', orderLog);

  // 踩坑 B：在 try/catch 里直接 return promise 而忘了写 await，异常会逃出当前 catch
  async function buggyCatch() {
    try {
      // 正确写法应该是 return await delay(...)，否则函数直接把 pending Promise 交出去了
      return await delay(10, '需要被当前 catch 兜底的错误', true);
    } catch (err) {
      console.log('加上 return await 后成功兜底异常:', err.message);
      return '兜底默认值';
    }
  }
  const fallback = await buggyCatch();
  console.log('buggyCatch 返回值:', fallback);
}

async function main() {
  await demoCallbackHell();
  await demoPromiseChain();
  await demoCombinators();
  const coroutineResult = await mockAsyncTask(42);
  console.log('协程函数最终返回的 Promise 结果:', coroutineResult);
  await demoPitfalls();
}

main().catch((err) => {
  console.error('未捕获异常:', err);
  process.exitCode = 1;
});

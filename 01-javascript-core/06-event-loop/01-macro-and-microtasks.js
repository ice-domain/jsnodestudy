/**
 * 实验 1：Event Loop 核心节奏——同步、微任务、宏任务与 async/await 执行顺序
 * 运行方式：node 01-javascript-core/06-event-loop/01-macro-and-microtasks.js
 */

'use strict';

function runCase1BasicOrder() {
  return new Promise((done) => {
    console.log('=== 1. 同步代码 vs 微任务 vs 宏任务基础顺序 ===');
    const trace = [];

    trace.push('1. 同步开始');

    setTimeout(() => {
      trace.push('6. 宏任务 setTimeout(0)');
      console.log('执行轨迹:\n  ' + trace.join('\n  '));
      done();
    }, 0);

    new Promise((resolve) => {
      // 踩过的坑：Promise 构造函数里的 executor 是同步立即执行的，不是异步！
      trace.push('2. Promise executor (同步)');
      resolve();
    }).then(() => {
      trace.push('4. 微任务 Promise.then');
    });

    queueMicrotask(() => {
      trace.push('5. 微任务 queueMicrotask (按入队顺序紧随 Promise.then)');
    });

    trace.push('3. 同步结束');
  });
}

function runCase2MicrotaskDraining() {
  return new Promise((done) => {
    console.log('\n=== 2. 微任务队列必须“彻底清空”才会进入下一个宏任务 ===');
    const trace = [];

    setTimeout(() => {
      trace.push('宏任务 A: setTimeout 1');
      // 在宏任务 A 内部再产生一个微任务，它会在宏任务 B 之前被清空
      Promise.resolve().then(() => {
        trace.push('宏任务 A 结束后清空的新微任务');
      });
    }, 0);

    setTimeout(() => {
      trace.push('宏任务 B: setTimeout 2');
      console.log('嵌套微任务轨迹:\n  ' + trace.join('\n  '));
      done();
    }, 0);

    Promise.resolve().then(() => {
      trace.push('微任务 1');
      // 在清空微任务期间又塞入新微任务：依然在本轮全部跑完，绝不会让宏任务 A 插队
      queueMicrotask(() => {
        trace.push('微任务 1 派生的微任务 2');
      });
    });
  });
}

function runCase3AsyncAwaitSplit() {
  return new Promise((done) => {
    console.log('\n=== 3. async/await 到底在哪一行切进微任务？ ===');
    const trace = [];

    async function asyncChild() {
      trace.push('2. asyncChild 内 await 之前 (同步)');
      // await 相当于 Promise.resolve(...).then(...)，先把下面的代码注册成微任务并让出控制权
      await Promise.resolve();
      trace.push('4. asyncChild 内 await 之后 (先入队的微任务率先恢复)');
    }

    trace.push('1. 外层同步开始');
    asyncChild();

    Promise.resolve().then(() => {
      trace.push('5. 后入队的 Promise.then 微任务');
    });

    setTimeout(() => {
      trace.push('6. 宏任务收尾');
      console.log('async/await 切分轨迹:\n  ' + trace.join('\n  '));
      done();
    }, 0);

    trace.push('3. 外层同步结束');
  });
}

function runCase4BoundedMicrotaskStarvationDemo() {
  return new Promise((done) => {
    console.log('\n=== 4. 安全演示：微任务插队会推迟宏任务（设置上限防止真卡死） ===');
    let timerFired = false;
    setTimeout(() => {
      timerFired = true;
      console.log('直到有界微任务全部清空后，setTimeout 宏任务才终于执行！');
      done();
    }, 0);

    let count = 0;
    function scheduleMicrotask() {
      if (count >= 5) {
        console.log(`微任务连续插队 ${count} 次结束，期间 timerFired = ${timerFired}`);
        return;
      }
      count += 1;
      // 踩坑警示：如果这里没有终止条件无限 queueMicrotask，下面的 setTimeout 永远饿死，进程卡死
      queueMicrotask(scheduleMicrotask);
    }
    queueMicrotask(scheduleMicrotask);
  });
}

async function main() {
  await runCase1BasicOrder();
  await runCase2MicrotaskDraining();
  await runCase3AsyncAwaitSplit();
  await runCase4BoundedMicrotaskStarvationDemo();
}

main().catch((err) => {
  console.error('实验执行出错:', err);
  process.exitCode = 1;
});

/**
 * 实验 2：Node.js 运行时下的 Event Loop 细节（nextTick 优先级 & I/O 回调中的 setImmediate）
 * 运行方式：node 01-javascript-core/06-event-loop/02-node-event-loop-order.js
 */

'use strict';

const fs = require('node:fs');

function demoNextTickVsPromise() {
  return new Promise((done) => {
    console.log('=== 1. Node.js 特色：process.nextTick 与 Promise.then 优先级 ===');
    const trace = [];

    // 即使 Promise.then 先写在这里，Node.js 在当前同步栈结束后仍会优先清空 nextTick 队列
    Promise.resolve().then(() => {
      trace.push('3. Promise.then 微任务');
    });

    queueMicrotask(() => {
      trace.push('4. queueMicrotask 微任务');
    });

    process.nextTick(() => {
      trace.push('2. process.nextTick (在普通微任务之前执行)');
      process.nextTick(() => {
        trace.push('2.1 嵌套的 process.nextTick 也会先于 Promise.then 跑完');
      });
    });

    setTimeout(() => {
      trace.push('5. setTimeout(0) 宏任务');
      console.log('Node.js 微任务顺序:\n  ' + trace.join('\n  '));
      done();
    }, 0);

    trace.push('1. 同步代码结束');
  });
}

function demoIoCallbackTimerVsImmediate() {
  return new Promise((done, reject) => {
    console.log('\n=== 2. 在 fs.readFile I/O 回调内：为什么 setImmediate 稳赢 setTimeout(0)？ ===');

    // 读取当前脚本文件自身，自包含触发一次真实 I/O 回调（Poll 阶段）
    fs.readFile(__filename, 'utf8', (err, content) => {
      if (err) return reject(err);

      const order = [];
      console.log(`已读取当前文件 (${content.length} 字符)，当前处于 libuv Poll 阶段 I/O 回调中:`);

      // Poll 阶段结束后，紧接着的下一站就是 Check 阶段（执行 setImmediate），
      // 而 setTimeout(0) 属于 Timers 阶段，得等本轮循环绕回下一轮开头才能执行！
      setTimeout(() => {
        order.push('Timers 阶段: setTimeout(..., 0)');
        if (order.length === 2) {
          console.log('I/O 回调内执行顺序:\n  1) ' + order[0] + '\n  2) ' + order[1]);
          done();
        }
      }, 0);

      setImmediate(() => {
        order.push('Check 阶段: setImmediate');
        if (order.length === 2) {
          console.log('I/O 回调内执行顺序:\n  1) ' + order[0] + '\n  2) ' + order[1]);
          done();
        }
      });
    });
  });
}

async function main() {
  await demoNextTickVsPromise();
  await demoIoCallbackTimerVsImmediate();
}

main().catch((err) => {
  console.error('实验执行出错:', err);
  process.exitCode = 1;
});

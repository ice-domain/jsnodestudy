/**
 * 实验 2：实测 libuv Event Loop 的关键可观测阶段与微任务插队时机
 * 涵盖阶段：Poll (I/O) -> Check (setImmediate) -> Close Callbacks -> 下一轮 Timers (setTimeout)
 * 运行方式：node 02-nodejs-core/01-architecture-and-eventloop/02-libuv-six-phases.js
 */

'use strict';

const fs = require('node:fs');
const net = require('node:net');

// 1. 演示“在 Poll 阶段（I/O 回调）内部”触发的各个阶段流转顺序
function demoSixPhasesFlow() {
  console.log('=== 1. 从 Poll 阶段出发，串起 Check -> Close -> 下一轮 Timers ===');
  const logs = [];

  return new Promise((resolve, reject) => {
    let serverSocket = null;
    let clientSocket = null;
    let closedCount = 0;

    function maybeFinish() {
      // 等客户端 socket、服务端 socket、以及 server 本身都关闭后，再统一输出并结束
      if (closedCount === 3) {
        console.log(logs.join('\n'));
        resolve();
      }
    }

    // 创建一个本地临时 TCP 服务器，port: 0 让操作系统自动挑一个空闲端口，避免端口冲突
    const server = net.createServer((socket) => {
      serverSocket = socket;
      socket.on('close', () => {
        logs.push('[Close Callbacks] 服务端 socket 已关闭 (close 事件)');
        closedCount += 1;
        maybeFinish();
      });
    });

    server.on('error', reject);

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      clientSocket = net.createConnection({ port, host: '127.0.0.1' });

      clientSocket.on('close', () => {
        logs.push('[Close Callbacks] 客户端 socket 已关闭 (close 事件)');
        closedCount += 1;
        maybeFinish();
      });

      // 等连接真正建立后，再读取当前脚本文件进入 Poll 阶段 I/O 回调
      clientSocket.on('connect', () => {
        fs.readFile(__filename, 'utf8', (err) => {
          if (err) {
            clientSocket.destroy();
            server.close();
            return reject(err);
          }

          logs.push('[Poll] fs.readFile I/O 回调开始执行');

          // 在 Poll 阶段销毁连接，它的 'close' 回调会被安排到本轮末尾的 Close Callbacks 阶段
          if (serverSocket) {
            serverSocket.destroy();
          } else {
            clientSocket.destroy();
          }

          // 1) 注册下一轮 Timers 阶段任务
          setTimeout(() => {
            logs.push('[Timers (下一轮)] setTimeout(..., 0) 执行');
            Promise.resolve().then(() => {
              logs.push('  -> [Microtask] Timers 回调结束后的 Promise.then');
              // 在微任务确认执行完毕后，再关闭 server，确保所有日志都已记录
              server.close(() => {
                logs.push('[Close Callbacks] TCP server.close() 完成');
                closedCount += 1;
                maybeFinish();
              });
            });
          }, 0);

          // 2) 注册紧接在 Poll 之后的 Check 阶段任务
          setImmediate(() => {
            logs.push('[Check] setImmediate 执行（紧随 Poll 之后，早于下一轮 Timers）');
            Promise.resolve().then(() => {
              logs.push('  -> [Microtask] Check 回调结束后的 Promise.then');
            });
          });

          // 3) 注册当前 Poll 回调结束后的插队微任务（nextTick 优先级高于 Promise.then）
          Promise.resolve().then(() => {
            logs.push('  -> [Microtask] Poll 回调结束后的 Promise.then');
          });

          process.nextTick(() => {
            logs.push('  -> [nextTick] Poll 回调结束后的 process.nextTick（最高插队优先级）');
          });

          logs.push('[Poll] fs.readFile I/O 回调同步部分结束');
        });
      });
    });
  });
}

// 2. 演示为什么不能在 process.nextTick 里无限递归（会导致 I/O 和定时器饥饿）
function demoNextTickStarvationGuard() {
  console.log('\n=== 2. process.nextTick 递归次数限制演示（防止饿死 Poll/Timers 阶段） ===');

  return new Promise((resolve) => {
    let count = 0;
    const maxCount = 3; // 初学者踩坑防护：必须设上限，否则后面的 setTimeout 永远没机会执行

    setTimeout(() => {
      console.log(`Timers 阶段的 setTimeout 终于执行了（说明上面只递归了 ${count} 次就收手了）`);
      resolve();
    }, 0);

    function scheduleTick() {
      if (count >= maxCount) return;
      count += 1;
      process.nextTick(() => {
        console.log(`process.nextTick 第 ${count} 次插队（此时事件循环一直卡在阶段切换门槛前）`);
        scheduleTick();
      });
    }

    scheduleTick();
  });
}

async function main() {
  await demoSixPhasesFlow();
  await demoNextTickStarvationGuard();
}

main().catch((err) => {
  console.error('实验执行出错:', err);
  process.exitCode = 1;
});

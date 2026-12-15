/**
 * 实验 1：探测 Node.js 底层体系结构（V8 + libuv + C++ Bindings）与 libuv 线程池并发验证
 * 运行方式：node 02-nodejs-core/01-architecture-and-eventloop/01-architecture-probe.js
 * 进阶对比：UV_THREADPOOL_SIZE=6 node 02-nodejs-core/01-architecture-and-eventloop/01-architecture-probe.js
 */

'use strict';

const crypto = require('node:crypto');
const os = require('node:os');

// 1. 查看通过 C++ Bindings 暴露给 JS 的底层引擎与核心 C 库版本
function inspectNodeArchitecture() {
  console.log('=== 1. Node.js 底层组件版本（JS 通过 C++ Bindings 读取） ===');
  const { node, v8, uv, openssl, llhttp, zlib } = process.versions;

  console.table([
    { 组件: 'Node.js', 版本: node, 职责: '运行时整体入口与 JS 标准库' },
    { 组件: 'V8', 版本: v8, 职责: 'JS 编译执行、调用栈、堆内存与 GC' },
    { 组件: 'libuv', 版本: uv, 职责: '跨平台事件循环、异步 I/O 与工作线程池' },
    { 组件: 'OpenSSL', 版本: openssl, 职责: 'TLS/HTTPS 加密与摘要算法' },
    { 组件: 'llhttp', 版本: llhttp || '内置', 职责: '高性能 HTTP/1.1 报文解析' },
    { 组件: 'zlib', 版本: zlib, 职责: '数据流压缩与解压' },
  ]);

  // process.binding 曾经是内部 C++ 桥接入口，现代 Node 更推荐使用标准 node:* 模块，
  // 这里仅查看逻辑 CPU 核心数与当前环境变量中的线程池设置
  const configuredPoolSize = process.env.UV_THREADPOOL_SIZE || '未设置（默认 4）';
  console.log(`当前机器逻辑 CPU 核心数: ${os.cpus().length}`);
  console.log(`当前 UV_THREADPOOL_SIZE: ${configuredPoolSize}\n`);
}

// 2. 用真实的异步加密任务验证 libuv 线程池（默认 4 线程）
// 为什么选 crypto.pbkdf2？因为它是 C++ 实现的 CPU 耗时操作，Node.js 会把它交给 libuv 线程池并发执行，
// 不会阻塞 JS 主线程，但会受限于线程池大小（默认最多同时跑 4 个）。
function probeLibuvThreadPool(taskCount = 6) {
  console.log(`=== 2. 同时发起 ${taskCount} 个异步 pbkdf2 任务，观察 libuv 线程池排队现象 ===`);

  const start = performance.now();
  const results = [];

  return new Promise((resolve, reject) => {
    let finished = 0;

    for (let i = 1; i <= taskCount; i++) {
      // 迭代 120000 次：单任务通常几十毫秒，既能看出明显的双批次台阶，又不会让脚本跑太久
      crypto.pbkdf2('my-secret-password', `salt-${i}`, 120_000, 64, 'sha512', (err) => {
        if (err) return reject(err);

        const elapsedMs = Math.round(performance.now() - start);
        results.push({
          任务编号: `Task-${i}`,
          完成耗时ms: elapsedMs,
        });

        finished += 1;
        if (finished === taskCount) {
          // 按完成时间排序打印，方便看出第 1~4 个和第 5~6 个之间是否有明显“时间台阶”
          results.sort((a, b) => a.完成耗时ms - b.完成耗时ms);
          console.table(results);

          console.log(
            '观察提示：在默认 UV_THREADPOOL_SIZE=4 下，前 4 个任务各自占满 4 个线程并行计算，' +
              '第 5、6 个任务必须等前面释放线程才能开始，因此耗时往往接近前 4 个的两倍。'
          );
          console.log(
            '踩坑提醒：fs.readFile / dns.lookup / zlib 也共用这个线程池！' +
              '如果线程池被大量耗时任务占满，连读本地小文件都可能变慢。'
          );
          resolve();
        }
      });
    }

    // 这一行立刻在同步阶段打印，证明 pbkdf2 确实没有阻塞 JS 主线程
    console.log(`已同步派发全部 ${taskCount} 个任务（耗时 ${Math.round(performance.now() - start)} ms），主线程继续往下走...`);
  });
}

async function main() {
  inspectNodeArchitecture();
  await probeLibuvThreadPool(6);
}

main().catch((err) => {
  console.error('实验执行出错:', err);
  process.exitCode = 1;
});

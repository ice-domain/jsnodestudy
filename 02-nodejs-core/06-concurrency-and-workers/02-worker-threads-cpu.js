/**
 * 实验 2：worker_threads 处理 CPU 密集型任务（对比主线程阻塞）与 SharedArrayBuffer/Atomics
 * 运行方式：node 02-nodejs-core/06-concurrency-and-workers/02-worker-threads-cpu.js
 */

'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

// 纯 CPU 密集型任务：统计 [start, end] 区间内质数的个数
function countPrimes(start, end) {
  let count = 0;
  for (let n = Math.max(2, start); n <= end; n++) {
    let isPrime = true;
    const limit = Math.sqrt(n);
    for (let d = 2; d <= limit; d++) {
      if (n % d === 0) {
        isPrime = false;
        break;
      }
    }
    if (isPrime) count++;
  }
  return count;
}

// --- Worker 线程逻辑：收到任务区间就开算，并用 Atomics 安全累加共享计数器 ---
if (!isMainThread) {
  const { start, end, sharedBuffer } = workerData;
  const count = countPrimes(start, end);
  // 演示共享内存：用 Atomics.add 保证多线程同时累加不发生竞态丢数
  if (sharedBuffer) {
    const sharedCounter = new Int32Array(sharedBuffer);
    Atomics.add(sharedCounter, 0, count);
  }
  parentPort.postMessage({ count, range: [start, end] });
  return;
}

// --- 以下为主线程逻辑 ---

function runWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: data });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`Worker 异常退出，code=${code}`));
    });
  });
}

// 启动一个 10ms 心跳定时器，用来观测“主线程 Event Loop 有没有被卡死”
function startHeartbeatProbe(intervalMs = 10) {
  let last = performance.now();
  let maxGap = 0;
  let ticks = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    const gap = now - last;
    if (gap > maxGap) maxGap = gap;
    last = now;
    ticks++;
  }, intervalMs);
  return {
    stop() {
      clearInterval(timer);
      return { ticks, maxGapMs: Number(maxGap.toFixed(1)) };
    },
  };
}

async function main() {
  const MAX_N = 600_000;

  // 1. 反面教材：直接在主线程同步硬算（会死死堵住 Event Loop）
  console.log(`=== A. 主线程同步计算 [2, ${MAX_N}] 质数 ===`);
  const probeSync = startHeartbeatProbe(10);
  const t0 = performance.now();
  // 先让出一次事件循环给定时器启动，再同步算完
  await new Promise((resolve) => setImmediate(resolve));
  const syncCount = countPrimes(2, MAX_N);
  const syncMs = performance.now() - t0;
  await new Promise((resolve) => setTimeout(resolve, 25));
  const syncHeartbeat = probeSync.stop();
  console.log(
    `主线程耗时: ${syncMs.toFixed(1)} ms，质数个数: ${syncCount}，心跳次数: ${syncHeartbeat.ticks}，最大心跳间隔: ${syncHeartbeat.maxGapMs} ms（明显卡顿）`
  );

  // 2. 正面示例：拆给 2 个 worker_threads 并行计算 + SharedArrayBuffer 共享计数
  console.log(`\n=== B. 2 个 worker_threads 并行计算 [2, ${MAX_N}] 质数 ===`);
  const sharedBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const sharedCounter = new Int32Array(sharedBuffer);
  const mid = Math.floor(MAX_N / 2);

  const probeWorker = startHeartbeatProbe(10);
  const t1 = performance.now();
  const [res1, res2] = await Promise.all([
    runWorker({ start: 2, end: mid, sharedBuffer }),
    runWorker({ start: mid + 1, end: MAX_N, sharedBuffer }),
  ]);
  const workerMs = performance.now() - t1;
  const workerHeartbeat = probeWorker.stop();

  const messageSum = res1.count + res2.count;
  const atomicSum = Atomics.load(sharedCounter, 0);

  // 严格校验三种方式结果完全一致
  assert.equal(messageSum, syncCount);
  assert.equal(atomicSum, syncCount);

  console.log(
    `并行总耗时: ${workerMs.toFixed(1)} ms，质数个数(消息汇总/Atomics): ${messageSum} / ${atomicSum}`
  );
  console.log(
    `主线程心跳次数: ${workerHeartbeat.ticks}，最大心跳间隔: ${workerHeartbeat.maxGapMs} ms（Event Loop 保持流畅！）`
  );
  console.log('说明：只有真正耗时的 CPU 任务才值得丢给 Worker，因为线程启动和通信本身也有开销。');
}

main().catch((err) => {
  console.error('实验运行失败:', err);
  process.exitCode = 1;
});

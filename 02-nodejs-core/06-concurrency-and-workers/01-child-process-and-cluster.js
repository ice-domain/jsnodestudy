/**
 * 实验 1：child_process（execFile / spawn / fork）与 cluster 多进程负载均衡
 * 运行方式：node 02-nodejs-core/06-concurrency-and-workers/01-child-process-and-cluster.js
 */

'use strict';

const assert = require('node:assert/strict');
const cluster = require('node:cluster');
const http = require('node:http');
const { execFile, spawn, fork } = require('node:child_process');

// --- 分支 1：如果作为 fork 子进程启动，通过 IPC 通道回传计算结果 ---
if (process.argv[2] === '--fork-child') {
  process.on('message', (msg) => {
    if (msg.type === 'square') {
      process.send({
        type: 'result',
        pid: process.pid,
        input: msg.value,
        output: msg.value * msg.value,
      });
    }
  });
  return;
}

// --- 分支 2：如果作为 cluster Worker 进程启动，提供极简 HTTP 服务并返回自己的 pid ---
if (cluster.isWorker) {
  const server = http.createServer((req, res) => {
    const payload = Buffer.from(
      JSON.stringify({ pid: process.pid, url: req.url }),
      'utf8'
    );
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': payload.length,
    });
    res.end(payload);
  });

  // 坑点提醒：cluster 模式下多个 Worker 传 port=0，会由主进程协调共享同一个真实端口
  server.listen(0, '127.0.0.1');

  // 收到主进程断开信号后优雅退出，避免留下孤儿进程
  process.on('message', (msg) => {
    if (msg === 'shutdown') {
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      server.close(() => process.exit(0));
    }
  });
  return;
}

// --- 以下均为主进程（Primary）逻辑 ---

// 1. execFile：缓冲输出 + 数组传参（避免 exec 字符串拼接引发 Shell 注入漏洞）
function demoExecFile() {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['-e', 'console.log("hello from execFile, node=" + process.version)'],
      (err, stdout) => {
        if (err) return reject(err);
        const out = stdout.trim();
        assert.ok(out.includes('hello from execFile'));
        console.log('1. [execFile] 子进程输出:', out);
        resolve();
      }
    );
  });
}

// 2. spawn：流式读取 stdout，适合大输出或长期运行任务（不担心爆 maxBuffer）
function demoSpawn() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '-e',
      'for (let i = 1; i <= 3; i++) console.log("chunk-" + i);',
    ]);
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      assert.equal(code, 0);
      const lines = Buffer.concat(chunks).toString('utf8').trim().split('\n');
      assert.deepEqual(lines, ['chunk-1', 'chunk-2', 'chunk-3']);
      console.log('2. [spawn] 流式收到分块:', lines);
      resolve();
    });
  });
}

// 3. fork：专为 Node 子进程设计，自带 IPC 消息通道（可直接互传 JS 对象）
function demoFork() {
  return new Promise((resolve, reject) => {
    const child = fork(__filename, ['--fork-child']);
    child.once('error', reject);
    child.once('message', (reply) => {
      assert.equal(reply.type, 'result');
      assert.equal(reply.output, 144);
      assert.notEqual(reply.pid, process.pid);
      console.log(`3. [fork] IPC 收到子进程(${reply.pid})结果: ${reply.input}^2 = ${reply.output}`);
      child.once('exit', () => resolve());
      // 坑点提醒：不用时记得断开 IPC 或 kill，否则主进程会一直被 IPC 通道吊着不退出
      child.kill();
    });
    child.send({ type: 'square', value: 12 });
  });
}

function httpGetJson(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { hostname: '127.0.0.1', port, path, headers: { Connection: 'close' } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      }
    );
    req.on('error', reject);
  });
}

// 4. cluster：派生 2 个 Worker 共享同一端口，验证多进程请求分发
async function demoCluster() {
  console.log('\n4. [cluster] 启动 2 个 Worker 演示多进程共享端口负载均衡...');
  const workerCount = 2;
  const workers = [];
  let sharedPort = null;

  await new Promise((resolve, reject) => {
    let listeningCount = 0;
    const onListening = (worker, address) => {
      if (sharedPort === null) {
        sharedPort = address.port;
      }
      listeningCount++;
      console.log(`   Worker PID=${worker.process.pid} 已就绪，共享端口: ${sharedPort}`);
      if (listeningCount === workerCount) {
        cluster.removeListener('listening', onListening);
        resolve();
      }
    };
    cluster.on('listening', onListening);

    for (let i = 0; i < workerCount; i++) {
      const w = cluster.fork();
      w.once('error', reject);
      workers.push(w);
    }
  });

  // 连续发 10 个请求，统计每个 Worker 处理了多少次
  const hitByPid = new Map();
  for (let i = 0; i < 10; i++) {
    const res = await httpGetJson(sharedPort, `/req-${i}`);
    hitByPid.set(res.pid, (hitByPid.get(res.pid) || 0) + 1);
  }

  console.log('   10 次请求分发统计（PID -> 次数）:', Object.fromEntries(hitByPid));
  const totalHandled = Array.from(hitByPid.values()).reduce((a, b) => a + b, 0);
  assert.equal(totalHandled, 10);

  // 优雅关闭所有 Worker 并等待它们全部退出
  await Promise.all(
    workers.map(
      (w) =>
        new Promise((resolve) => {
          w.once('exit', () => resolve());
          w.send('shutdown');
        })
    )
  );
  console.log('   所有 Worker 已优雅退出，无孤儿进程残留！');
}

async function main() {
  console.log(`主进程 PID=${process.pid}`);
  await demoExecFile();
  await demoSpawn();
  await demoFork();
  await demoCluster();
}

main().catch((err) => {
  console.error('实验运行失败:', err);
  process.exitCode = 1;
});

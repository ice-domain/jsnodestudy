/**
 * 实验 2：闭包与内存泄漏排查演示
 * 运行方式：node 01-javascript-core/03-scope-and-closure/02-closure-memory-leak.js
 */

'use strict';

function formatMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function logMemory(label) {
  const { heapUsed, external } = process.memoryUsage();
  console.log(`[内存快照] ${label} | heapUsed = ${formatMB(heapUsed)}, external = ${formatMB(external)}`);
}

console.log('=== 1. 常见踩坑：长生命周期数组/订阅器挂住闭包，导致大对象无法释放 ===');

const leakedHandlers = [];

function registerLeakyTask(taskId) {
  // 假设这是一个很大的临时缓存或请求上下文（约 4MB 字符串数组）
  const hugePayload = new Array(200_000).fill(`task-${taskId}-payload`);

  // 踩过的坑：handler 放进了全局 leakedHandlers，就算 task 已经结束，
  // 只要数组里不移除它，hugePayload 就会顺着闭包引用链一直活着
  leakedHandlers.push(() => hugePayload.length);
}

logMemory('初始状态');
for (let i = 0; i < 4; i++) {
  registerLeakyTask(i);
}
logMemory('注册 4 个未清理闭包后');

// 正确做法：业务结束时主动清空注册表（或 removeListener / clearInterval）
leakedHandlers.length = 0;
console.log('已清空 leakedHandlers 引用（下一次 GC 触发时即可回收）');

console.log('\n=== 2. 隐蔽踩坑：同一作用域下多个闭包共享 Context 引发“连坐” ===');

let retainedPing = null;

function createLeakyPair() {
  // 大块数据：本来只给 unusedHeavyFn 用
  const hugeData = Buffer.alloc(16 * 1024 * 1024, 1);

  function unusedHeavyFn() {
    return hugeData.byteLength;
  }

  // 注意：ping 函数压根没用到 hugeData，按直觉它不应该占 16MB 内存！
  // 但因为 unusedHeavyFn 引用了 hugeData，两个内层函数在同一作用域下共享外层 Context，
  // 只要外部还抓着 ping（并且 unusedHeavyFn 在同一作用域里形成闭包），hugeData 就可能被连带着留下来
  function ping() {
    return 'pong';
  }

  // 把 unusedHeavyFn 挂在 ping 的某个辅助属性上模拟共存，或直接同处一个复杂闭包工厂中
  ping._debugHelper = unusedHeavyFn;
  return ping;
}

retainedPing = createLeakyPair();
console.log('调用 retainedPing():', retainedPing());
logMemory('持有带隐藏共享闭包的 retainedPing 后（注意 external 的 16MB Buffer）');

// 修复方案 1：主动释放不再需要的闭包引用
retainedPing = null;
console.log('已将 retainedPing 置为 null，解除整个引用链');

console.log('\n=== 3. 避坑实践：大对象用完即释放 & 拆小作用域 ===');

function createCleanWorker() {
  // 只在初始化阶段读取一次大对象，提取出需要的小结果，别把大对象本身放进长期闭包
  let summarySize = 0;
  {
    const tempBuffer = Buffer.alloc(8 * 1024 * 1024, 2);
    summarySize = tempBuffer.byteLength;
    // tempBuffer 离开块级作用域后，没有任何闭包捕获它，立刻变成可回收状态
  }

  return function report() {
    return `仅保留轻量的摘要数值: ${summarySize} bytes`;
  };
}

const cleanReport = createCleanWorker();
console.log(cleanReport());
logMemory('使用独立块级作用域隔离临时大对象后');

console.log('\n排查经验小结：');
console.log('1) 闭包不会凭空泄漏，只有“长生命周期容器 + 没解绑的闭包”才会持续涨内存。');
console.log('2) 调试时可以用 node --expose-gc 配合 global.gc() 和 process.memoryUsage() 验证是否真的能回收。');
console.log('3) 大型临时变量尽量用独立块级作用域包起来，或者只把摘要值留给闭包。');

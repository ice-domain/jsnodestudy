/**
 * 实验 2：堆内存分配与 V8 垃圾回收可达性模拟
 * 运行方式：node 01-javascript-core/01-language-foundations/02-memory-and-gc.js
 * 提示：如果想手动触发 GC 看更明显的回收对比，也可以用 `node --expose-gc ...` 运行
 */

'use strict';

// 把字节数转成 MB，方便肉眼看懂内存变化
function formatMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function printMemory(label) {
  const { heapUsed, heapTotal, rss } = process.memoryUsage();
  console.log(
    `[${label}] heapUsed=${formatMB(heapUsed)}, heapTotal=${formatMB(heapTotal)}, rss=${formatMB(rss)}`
  );
}

console.log('=== 1. 临时大对象分配与脱离引用后的变化 ===');
printMemory('初始状态');

function allocateTemporaryBuffer() {
  // 故意创建较多的字符串对象放进数组，模拟一次性占用堆内存的场景
  const tempList = [];
  for (let i = 0; i < 200000; i++) {
    tempList.push(`item-${i}-${'x'.repeat(20)}`);
  }
  printMemory('函数内分配 20 万条字符串后');
  return tempList.length;
}

const count = allocateTemporaryBuffer();
console.log('函数返回结果（仅保留数字，不保留数组引用）:', count);

// 如果启动时带了 --expose-gc，就主动跑一次 GC；没带也没关系，脚本同样能正常跑完
if (typeof global.gc === 'function') {
  global.gc();
  printMemory('手动触发 GC 后');
} else {
  printMemory('函数返回后（未强制 GC，等待 V8 自动回收）');
}

console.log('\n=== 2. 内存泄漏常见坑：全局缓存只增不减 & 意外强引用 ===');

// 踩坑写法：一个挂在模块/全局作用域里的缓存数组，如果只 push 不清理，GC 永远认为里面的对象“可达”
const leakyCache = [];

function createBigRecord(id) {
  const payload = new Array(50000).fill(`record-${id}`);
  leakyCache.push(payload);
}

for (let i = 0; i < 5; i++) {
  createBigRecord(i);
}
printMemory('向全局缓存写入 5 份大数组后');

// 修复方式 1：不再需要时解除强引用（例如清空缓存）
leakyCache.length = 0;
if (typeof global.gc === 'function') {
  global.gc();
  printMemory('清空 leakyCache 并 GC 后');
} else {
  printMemory('清空 leakyCache 解除引用后');
}

console.log('\n=== 3. WeakMap 弱引用对比：对象本身没人用时不会挡住 GC ===');

// 为什么这里用 WeakMap：如果用普通 Map 存额外元数据，就算原对象被设为 null，Map 还是死死抓着它不放；
// WeakMap 的键是弱引用，不会阻碍垃圾回收。
const metadataStore = new WeakMap();

let sessionObj = { userId: 1001, name: 'learner' };
metadataStore.set(sessionObj, { createdAt: Date.now(), role: 'beginner' });
console.log('释放前能否读取 WeakMap 元数据:', Boolean(metadataStore.get(sessionObj)));

// 断开唯一强引用，之后 V8 GC 就可以自由回收 sessionObj 及其对应的 WeakMap 条目
sessionObj = null;
console.log('已将 sessionObj 置为 null，后续 V8 GC 可自动回收该对象及弱引用记录。');

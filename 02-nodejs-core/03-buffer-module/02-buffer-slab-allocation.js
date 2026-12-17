/**
 * 实验 2：Buffer 的 Slab 内存池分配机制、allocUnsafe 隐患与视图共享陷阱
 * 运行方式：node 02-nodejs-core/03-buffer-module/02-buffer-slab-allocation.js
 */

'use strict';

const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');

// 1. 探究 Slab 内存分配算法：为什么多个小 Buffer 会共享同一个 ArrayBuffer？
function demoSlabAllocation() {
  const halfPool = Buffer.poolSize >>> 1; // 大小分界线：池子大小的一半
  console.log(`=== 1. Slab 内存池分配验证（当前 Node.js Buffer.poolSize = ${Buffer.poolSize} 字节）===`);
  console.log(`大小分界线 (Buffer.poolSize >>> 1): ${halfPool} 字节`);
  // 踩坑提示：老教材常写死 poolSize 是 8192 (8KB)，但新版 Node.js（如 v26）已升级为 65536 (64KB)
  assert.equal(Buffer.poolSize >= 8192, true);

  // 规则：当申请长度 < halfPool 时，
  // Buffer.allocUnsafe 和 Buffer.from 都会尝试从共享的 Slab 池中切分
  const small1 = Buffer.allocUnsafe(16);
  const small2 = Buffer.allocUnsafe(32);
  const smallFrom = Buffer.from('hello slab');

  console.log('small1 -> byteLength:', small1.byteLength, 'byteOffset:', small1.byteOffset, '底层 ArrayBuffer 大小:', small1.buffer.byteLength);
  console.log('small2 -> byteLength:', small2.byteLength, 'byteOffset:', small2.byteOffset, '底层 ArrayBuffer 大小:', small2.buffer.byteLength);
  console.log('smallFrom -> byteLength:', smallFrom.byteLength, 'byteOffset:', smallFrom.byteOffset, '底层 ArrayBuffer 大小:', smallFrom.buffer.byteLength);

  // 关键验证：如果是同一个 Slab 切出来的，它们的底层 .buffer（ArrayBuffer）是严格相等的同一个对象！
  assert.equal(small1.buffer, small2.buffer);
  assert.equal(small1.buffer, smallFrom.buffer);
  console.log('验证成功：small1、small2 与 smallFrom 共享同一块 Slab 底层 ArrayBuffer！');

  // 如果当前 Slab 剩余空间不够放下新申请的“小 Buffer”，则会开辟一块新 Slab
  // 这里连续申请两块接近 halfPool 的内存，必定触发 Slab 切换
  const chunkA = Buffer.allocUnsafe(halfPool - 1);
  const chunkB = Buffer.allocUnsafe(halfPool - 1);
  console.log('chunkA 底层 buffer 是否仍与 small1 相同:', chunkA.buffer === small1.buffer);
  console.log('chunkB 放不下旧 Slab，触发新 Slab 切换，与 chunkA 同一池吗:', chunkB.buffer === chunkA.buffer);
  assert.notEqual(chunkB.buffer, chunkA.buffer);

  // 当申请大小 >= halfPool 时，不再走共享 Slab，而是单独分配独立 ArrayBuffer
  const large = Buffer.allocUnsafe(halfPool);
  console.log(`large (${halfPool}B) -> byteOffset:`, large.byteOffset, '底层 ArrayBuffer 大小:', large.buffer.byteLength);
  assert.equal(large.byteOffset, 0);
  assert.equal(large.buffer.byteLength, halfPool);
  assert.notEqual(large.buffer, chunkB.buffer);

  // 而 Buffer.alloc(16) 因为要保证绝对安全清零，不会复用未清零的共享池（直接分配独立零填充内存）
  const safeSmall = Buffer.alloc(16);
  console.log('Buffer.alloc(16) -> byteOffset:', safeSmall.byteOffset, '底层 ArrayBuffer 大小:', safeSmall.buffer.byteLength);
  assert.equal(safeSmall.byteOffset, 0);
  assert.equal(safeSmall.buffer.byteLength, 16);
}

// 2. 演示为什么 allocUnsafe 不安全：如果旧内存没覆盖，会读到残留数据
function demoAllocUnsafeRisk() {
  console.log('\n=== 2. allocUnsafe 未清零风险与正确用法 ===');

  // allocUnsafe 不会主动清零，里面可能是随机字节或旧缓存碎片
  const unsafeBuf = Buffer.allocUnsafe(12);
  console.log('刚申请的 allocUnsafe(12) 原始十六进制内容（可能含旧数据）:', unsafeBuf.toString('hex'));

  // 如果确定会立刻全量填充，比如先 fill 或写入完整数据，才适合用 allocUnsafe
  unsafeBuf.fill(0);
  assert.equal(unsafeBuf.every((byte) => byte === 0), true);
  console.log('手动 fill(0) 清零后:', unsafeBuf.toString('hex'));
}

// 3. 踩坑重点：subarray() 是共享内存视图，不是深拷贝；以及 Buffer.concat 的正确合并
function demoSubarrayViewAndConcat() {
  console.log('\n=== 3. subarray 共享视图陷阱与 Buffer.concat 合并 ===');

  const original = Buffer.from('user=alice&role=guest');
  // 截取 "guest" 这段视图
  const roleSlice = original.subarray(16);
  console.log('原 Buffer:', original.toString());
  console.log('subarray(16) 切片:', roleSlice.toString());

  // 踩坑点：直接修改切片，原 Buffer 会被一起改掉！
  roleSlice.write('admin');
  console.log('修改切片为 admin 后，原 Buffer 竟然也变了:', original.toString());
  assert.equal(original.toString(), 'user=alice&role=admin');

  // 如果想安全复制一份互不影响的切片，使用 Buffer.from(slice)
  const isolatedCopy = Buffer.from(roleSlice);
  isolatedCopy.write('xxxxx');
  assert.equal(original.toString(), 'user=alice&role=admin');
  console.log('使用 Buffer.from(slice) 深拷贝后修改副本，原 Buffer 不受影响:', original.toString());

  // 多个 Buffer 碎片合并：推荐使用 Buffer.concat(list, totalLength)
  // 预先传入 totalLength 可以避免内部再遍历一次数组统计总长度，性能更好
  const parts = [Buffer.from('Node'), Buffer.from('.js '), Buffer.from('Buffer')];
  const merged = Buffer.concat(parts, 14);
  console.log('Buffer.concat 合并结果:', merged.toString());
  assert.equal(merged.toString(), 'Node.js Buffer');
}

function main() {
  demoSlabAllocation();
  demoAllocUnsafeRisk();
  demoSubarrayViewAndConcat();
}

main();

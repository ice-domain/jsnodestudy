/**
 * 实验 1：Buffer 基础创建、与 Uint8Array 的关系、字符编码及中文切分乱码实验
 * 运行方式：node 02-nodejs-core/03-buffer-module/01-buffer-basics-and-encoding.js
 */

'use strict';

const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const { StringDecoder } = require('node:string_decoder');

// 1. 验证 Buffer 本质上是 Uint8Array 的子类，且长度创建后固定
function demoBufferAndUint8Array() {
  console.log('=== 1. Buffer 与 Uint8Array 的关系及基础创建 ===');

  // alloc 会把申请到的 6 个字节全部清零（0x00），安全但略有一点清零开销
  const zeroBuf = Buffer.alloc(6);
  console.log('Buffer.alloc(6):', zeroBuf);
  console.log('zeroBuf instanceof Uint8Array:', zeroBuf instanceof Uint8Array);
  assert.equal(zeroBuf instanceof Uint8Array, true);

  // Buffer.from 支持从字符串、普通字节数组、甚至另一个 Buffer 创建（会拷贝数据）
  const helloBuf = Buffer.from('Hello', 'utf8');
  const bytesBuf = Buffer.from([0x4e, 0x6f, 0x64, 0x65]); // 'Node' 的 ASCII 十六进制
  console.log('从字符串创建:', helloBuf, '->', helloBuf.toString('utf8'));
  console.log('从字节数组创建:', bytesBuf, '->', bytesBuf.toString('utf8'));

  // 修改单个字节（范围 0~255），注意：长度不可动态 push 扩容
  const mutBuf = Buffer.from('abc');
  mutBuf[0] = 0x41; // 'a'(97) 改成 'A'(65)
  console.log('原地修改第 0 个字节后:', mutBuf.toString('utf8'));
  assert.equal(mutBuf.toString('utf8'), 'Abc');
}

// 2. 踩坑重点：字符串长度 str.length 与真实字节长度 Buffer.byteLength 的区别
function demoEncodingAndByteLength() {
  console.log('\n=== 2. 编码转换（UTF-8 / Hex / Base64）与字节长度陷阱 ===');

  const mixedText = '你好Node';
  const buf = Buffer.from(mixedText, 'utf8');

  // 踩坑点：'你好Node'.length 是字符数 6，但每个中文在 UTF-8 下占 3 个字节！
  console.log(`文本 "${mixedText}" 的 str.length = ${mixedText.length}`);
  console.log(`文本 "${mixedText}" 的 Buffer.byteLength = ${Buffer.byteLength(mixedText, 'utf8')}`);
  assert.equal(mixedText.length, 6);
  assert.equal(buf.length, 10); // 3*2 + 4 = 10 字节

  // 常见二进制传输编码：hex（每字节变 2 个十六进制字符）与 base64（每 3 字节变 4 个可打印字符）
  const hexStr = buf.toString('hex');
  const base64Str = buf.toString('base64');
  console.log('hex 编码:', hexStr);
  console.log('base64 编码:', base64Str);

  // 还原验证：按对应编码解码回来，数据必须完全一致
  assert.equal(Buffer.from(hexStr, 'hex').toString('utf8'), mixedText);
  assert.equal(Buffer.from(base64Str, 'base64').toString('utf8'), mixedText);
}

// 3. 踩坑重点：多字节中文被网络/文件分块切碎时，直接 toString 会出现乱码
function demoChunkSplitAndStringDecoder() {
  console.log('\n=== 3. 中文分块截断乱码演示 vs StringDecoder 正确解法 ===');

  const fullBuf = Buffer.from('你好世界', 'utf8'); // 4 个汉字共 12 个字节
  // 模拟底层每次固定只收到 4 字节（第 1 块：3字节"你" + 1字节残缺的"好"）
  const chunk1 = fullBuf.subarray(0, 4);
  const chunk2 = fullBuf.subarray(4, 8);
  const chunk3 = fullBuf.subarray(8, 12);

  // 错误做法：每一块直接 .toString('utf8')，残缺字节会被强行解码成替换字符 ''
  const brokenResult =
    chunk1.toString('utf8') + chunk2.toString('utf8') + chunk3.toString('utf8');
  console.log('直接分块 toString("utf8") 拼接结果（出现乱码）:', brokenResult);
  assert.equal(brokenResult.includes('\uFFFD'), true);

  // 正确做法：使用 StringDecoder 暂存块尾尚未凑齐的多字节字符，等下一块到了再拼
  const decoder = new StringDecoder('utf8');
  const part1 = decoder.write(chunk1); // 只吐出完整的 "你"，把第 4 个字节先存起来
  const part2 = decoder.write(chunk2); // 拼出完整 "好" + 暂存残缺字节
  const part3 = decoder.write(chunk3); // 拼出完整 "世" + "界"
  const tail = decoder.end(); // 流结束时刷新缓冲区
  const cleanResult = part1 + part2 + part3 + tail;

  console.log(`StringDecoder 逐块输出: [${part1}] + [${part2}] + [${part3}] + [${tail}]`);
  console.log('StringDecoder 最终拼接结果:', cleanResult);
  assert.equal(cleanResult, '你好世界');
}

function main() {
  demoBufferAndUint8Array();
  demoEncodingAndByteLength();
  demoChunkSplitAndStringDecoder();
}

main();

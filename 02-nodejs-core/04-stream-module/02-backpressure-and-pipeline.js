/**
 * 实验 2：深入理解背压（Backpressure）、highWaterMark / drain 协调，以及 pipeline 自动错误清理
 * 运行方式：node 02-nodejs-core/04-stream-module/02-backpressure-and-pipeline.js
 */

'use strict';

const assert = require('node:assert/strict');
const { Readable, Writable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// 创建一个“慢速消费者”Writable：每次写入需要等待 5ms，highWaterMark 设为极小的 64 字节便于观察积压
function createSlowWritable(stats) {
  return new Writable({
    highWaterMark: 64,
    write(chunk, _encoding, callback) {
      stats.writtenBytes += chunk.length;
      // 记录写入期间内部缓冲区堆积的最大字节数（writableLength）
      if (this.writableLength > stats.maxBufferedBytes) {
        stats.maxBufferedBytes = this.writableLength;
      }
      setTimeout(callback, 5);
    },
  });
}

// 1. 反面教材：无视 write() 返回 false，直接循环疯狂写入（无背压控制）
async function demoWithoutBackpressure() {
  console.log('=== 1. 反面示范：无视 write() 返回值，疯狂推送导致缓冲区堆积 ===');
  const stats = { writtenBytes: 0, maxBufferedBytes: 0, falseCount: 0 };
  const slowWriter = createSlowWritable(stats);

  const finishPromise = new Promise((resolve) => slowWriter.on('finish', resolve));

  // 一口气塞入 20 个 32 字节的数据块（总共 640 字节，远超 64B 水位线）
  for (let i = 0; i < 20; i++) {
    const chunk = Buffer.alloc(32, i);
    const canContinue = slowWriter.write(chunk);
    if (!canContinue) {
      stats.falseCount++;
    }
  }
  slowWriter.end();
  await finishPromise;

  console.log(`写入总量: ${stats.writtenBytes}B, write() 返回 false 次数: ${stats.falseCount}, 缓冲区峰值堆积: ${stats.maxBufferedBytes}B`);
  // 因为不听劝阻一直强行写，缓冲区积压远高于 64B 水位线
  assert.equal(stats.writtenBytes, 640);
  assert.equal(stats.maxBufferedBytes > 128, true);
}

// 2. 正确示范：当 write() 返回 false 时立刻暂停，等待 'drain' 事件再继续（背压生效）
async function demoWithBackpressure() {
  console.log('\n=== 2. 正确示范：遵守 write() -> false 暂停，监听 drain 恢复（背压协调）===');
  const stats = { writtenBytes: 0, maxBufferedBytes: 0, drainCount: 0 };
  const slowWriter = createSlowWritable(stats);

  const finishPromise = new Promise((resolve) => slowWriter.on('finish', resolve));

  let index = 0;
  const totalChunks = 20;

  function pushNext() {
    let ok = true;
    while (index < totalChunks && ok) {
      const chunk = Buffer.alloc(32, index);
      index++;
      // 踩坑提醒：即使返回 false，这一次的 chunk 也已经被写进队列了，千万别在 drain 后重复写这一块！
      ok = slowWriter.write(chunk);
    }

    if (index >= totalChunks) {
      slowWriter.end();
    } else {
      // ok === false：亮红灯了，停止循环，等 'drain' 事件排干后再接着推
      slowWriter.once('drain', () => {
        stats.drainCount++;
        pushNext();
      });
    }
  }

  pushNext();
  await finishPromise;

  console.log(`写入总量: ${stats.writtenBytes}B, 触发 drain 恢复次数: ${stats.drainCount}, 缓冲区峰值堆积: ${stats.maxBufferedBytes}B`);
  assert.equal(stats.writtenBytes, 640);
  assert.equal(stats.drainCount > 0, true);
  // 有了背压控制，峰值堆积被牢牢锁死在 highWaterMark(64B) 附近，不会无限膨胀！
  assert.equal(stats.maxBufferedBytes <= 64, true);
}

// 3. 验证 pipeline 相比传统 .pipe() 的关键优势：下游报错时自动销毁上游防止资源泄漏
async function demoPipelineErrorCleanup() {
  console.log('\n=== 3. pipeline 错误传播与自动销毁所有流（防泄漏）===');

  let sourceDestroyed = false;
  const fastSource = new Readable({
    read() {
      this.push(Buffer.from('payload'));
    },
    destroy(err, callback) {
      sourceDestroyed = true;
      callback(err);
    },
  });

  let stepCount = 0;
  const faultyTransform = new Transform({
    transform(chunk, _enc, callback) {
      stepCount++;
      if (stepCount === 2) {
        callback(new Error('模拟下游解析遇到非法数据包'));
        return;
      }
      callback(null, chunk);
    },
  });

  const sink = new Writable({
    write(_chunk, _enc, callback) {
      callback();
    },
  });

  try {
    await pipeline(fastSource, faultyTransform, sink);
    assert.fail('预期应该抛出错误');
  } catch (err) {
    console.log('pipeline 统一捕获错误:', err.message);
    console.log('上游 Readable 是否已被自动 destroy 清理:', sourceDestroyed);
    assert.equal(err.message, '模拟下游解析遇到非法数据包');
    assert.equal(sourceDestroyed, true);
  }
}

async function main() {
  await demoWithoutBackpressure();
  await demoWithBackpressure();
  await demoPipelineErrorCleanup();
}

main();

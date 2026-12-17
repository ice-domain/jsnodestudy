/**
 * 实验 1：四大核心流类型（Readable / Writable / Duplex / Transform）自定义实现与 pipeline 串联
 * 运行方式：node 02-nodejs-core/04-stream-module/01-stream-types-and-transform.js
 */

'use strict';

const assert = require('node:assert/strict');
const { Readable, Writable, Duplex, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// 1. 自定义 Readable：模拟按需产生原始日志行（只有下游拉取时 _read 才吐数据）
class LogSourceStream extends Readable {
  constructor(logs, options) {
    super(options);
    this.logs = logs;
    this.index = 0;
  }

  _read() {
    if (this.index >= this.logs.length) {
      // 坑点提醒：必须 push(null) 通知下游“数据已全部发完”，否则流永远不会触发 end
      this.push(null);
      return;
    }
    const line = this.logs[this.index++];
    this.push(line + '\n');
  }
}

// 2. 自定义 Transform：把文本日志解析成对象并对敏感手机号脱敏（演示 objectMode）
class LogMaskTransform extends Transform {
  constructor() {
    // readableObjectMode: true 表示输入是字节 Buffer，但输出是 JS 对象
    super({ readableObjectMode: true });
    this.carry = '';
  }

  _transform(chunk, _encoding, callback) {
    // 拼接上一次半行残留，按换行切分（处理网络/文件分块截断行）
    const text = this.carry + chunk.toString('utf8');
    const lines = text.split('\n');
    this.carry = lines.pop(); // 最后一段可能是不完整行，留到下一块或 _flush

    for (const line of lines) {
      if (!line.trim()) continue;
      // 把 11 位手机号中间 4 位替换成 ****
      const masked = line.replace(/(1\d{2})\d{4}(\d{4})/g, '$1****$2');
      this.push({ rawLength: line.length, masked });
    }
    // 坑点提醒：无论同步异步，处理结束必须调用 callback()，否则后续数据全部卡死
    callback();
  }

  _flush(callback) {
    if (this.carry.trim()) {
      const masked = this.carry.replace(/(1\d{2})\d{4}(\d{4})/g, '$1****$2');
      this.push({ rawLength: this.carry.length, masked });
    }
    callback();
  }
}

// 3. 自定义 Writable：接收处理后的对象并落盘/汇总到内存数组
class MemoryCollectorWritable extends Writable {
  constructor(bucket) {
    super({ objectMode: true });
    this.bucket = bucket;
  }

  _write(record, _encoding, callback) {
    this.bucket.push(record);
    callback();
  }
}

// 4. 自定义 Duplex：演示“读通道和写通道完全独立”（区别于 Transform 的“写了加工再吐出”）
class EchoDuplex extends Duplex {
  constructor() {
    super();
    this.incomingReplies = ['[服务器欢迎语]', '[心跳 ACK]', null];
    this.receivedFromClient = [];
  }

  _read() {
    // 读端独立产出服务器发给客户端的消息
    this.push(this.incomingReplies.shift());
  }

  _write(chunk, _encoding, callback) {
    // 写端独立消费客户端发给服务器的消息，两者互不耦合
    this.receivedFromClient.push(chunk.toString('utf8'));
    callback();
  }
}

async function demoPipelineWithTransform() {
  console.log('=== 1. Readable -> Transform -> Writable（使用 stream/promises pipeline）===');
  const rawLogs = [
    'INFO user=Alice phone=13812345678 action=login',
    'WARN user=Bob phone=13987654321 action=retry',
  ];
  const collected = [];

  // 推荐使用 pipeline：自动管理背压，且任意环节报错会自动销毁所有流
  await pipeline(
    new LogSourceStream(rawLogs),
    new LogMaskTransform(),
    new MemoryCollectorWritable(collected)
  );

  console.log('脱敏收集结果:', collected);
  assert.equal(collected.length, 2);
  assert.equal(collected[0].masked.includes('138****5678'), true);
  assert.equal(collected[1].masked.includes('139****4321'), true);
}

async function demoIndependentDuplex() {
  console.log('\n=== 2. Duplex 独立双工通道演示（写与读互不干扰）===');
  const duplex = new EchoDuplex();

  const serverMessages = [];
  duplex.on('data', (chunk) => {
    serverMessages.push(chunk.toString('utf8'));
  });

  const endPromise = new Promise((resolve) => duplex.on('end', resolve));

  // 向 Duplex 写端发送客户端指令
  duplex.write('PING');
  duplex.write('GET /status');
  duplex.end();

  await endPromise;
  console.log('Duplex 写端收到的客户端消息:', duplex.receivedFromClient);
  console.log('Duplex 读端吐出的服务端消息:', serverMessages);

  assert.deepEqual(duplex.receivedFromClient, ['PING', 'GET /status']);
  assert.deepEqual(serverMessages, ['[服务器欢迎语]', '[心跳 ACK]']);
}

async function main() {
  await demoPipelineWithTransform();
  await demoIndependentDuplex();
}

main();

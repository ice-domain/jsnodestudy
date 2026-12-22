/**
 * 实验 1：node:fs 同步、Promise 异步与大文件流式读写（含临时目录自动清理）
 * 运行方式：node 02-nodejs-core/05-fs-and-network/01-fs-sync-async-stream.js
 */

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

// 计算文件 SHA-256（流式计算，避免把整个文件读进内存）
async function sha256OfFile(filePath) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest('hex');
}

async function main() {
  // 为什么用 os.tmpdir() + mkdtemp：避免在仓库目录遗留实验垃圾文件，且每次运行目录名唯一
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsnode-fs-demo-'));
  console.log('1. 创建临时实验目录:', tmpDir);

  try {
    // --- A. 同步读写（仅适合启动加载配置等一次性操作，绝不要放进高并发请求回调里） ---
    const configPath = path.join(tmpDir, 'config.json');
    const config = { app: 'jsnodestudy', port: 3000, note: '同步读写演示' };
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    const parsedConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.deepEqual(parsedConfig, config);
    console.log('2. 同步读写 config.json 成功:', parsedConfig.app);

    // --- B. Promise 异步读写（现代 Node.js 首选，非阻塞且代码清爽） ---
    const noteA = path.join(tmpDir, 'note-a.txt');
    const noteB = path.join(tmpDir, 'note-b.txt');
    // 使用 Promise.all 让两个独立文件并发写入，比串行 await 更快
    await Promise.all([
      fsp.writeFile(noteA, '你好，这是异步写入文件 A\n', 'utf8'),
      fsp.writeFile(noteB, '你好，这是异步写入文件 B\n', 'utf8'),
    ]);
    const [textA, statA, entries] = await Promise.all([
      fsp.readFile(noteA, 'utf8'),
      fsp.stat(noteA),
      fsp.readdir(tmpDir),
    ]);
    assert.ok(textA.includes('文件 A'));
    assert.ok(statA.isFile() && statA.size > 0);
    console.log('3. Promise 异步并发读写完成，目录文件数:', entries.length, 'note-a 字节数:', statA.size);

    // 坑点提醒：读取不存在的文件会抛出 code === 'ENOENT' 错误，生产代码要针对性捕获
    const missingFile = path.join(tmpDir, 'not-exists.txt');
    try {
      await fsp.readFile(missingFile, 'utf8');
      assert.fail('不应该能读到不存在的文件');
    } catch (err) {
      assert.equal(err.code, 'ENOENT');
      console.log('4. 正确捕获文件不存在错误:', err.code);
    }

    // 安全写入技巧：先写同目录临时文件，写完再 rename 覆盖目标（防止写到一半崩溃损坏原文件）
    const safeTarget = path.join(tmpDir, 'state.json');
    const safeTemp = path.join(tmpDir, 'state.json.tmp');
    await fsp.writeFile(safeTemp, JSON.stringify({ version: 2 }), 'utf8');
    await fsp.rename(safeTemp, safeTarget);
    const state = JSON.parse(await fsp.readFile(safeTarget, 'utf8'));
    assert.equal(state.version, 2);
    console.log('5. 临时文件 + rename 安全写入完成:', state);

    // --- C. 流式读写与校验（适合大文件拷贝/加工，内存占用保持恒定） ---
    const bigSrc = path.join(tmpDir, 'big-source.log');
    const bigCopy = path.join(tmpDir, 'big-copy.log');
    const bigUpper = path.join(tmpDir, 'big-upper.log');

    // 先流式生成一个约 2MB 的日志文件（40000 行）
    const lineChunk = 'info user=beginner action=learn-nodejs-stream-and-fs\n';
    const totalLines = 40000;
    const genStream = fs.createWriteStream(bigSrc);
    for (let i = 0; i < totalLines; i++) {
      // 坑点提醒：遵守背压信号，避免同步狂 write 把内存堆爆
      if (!genStream.write(lineChunk)) {
        await new Promise((resolve) => genStream.once('drain', resolve));
      }
    }
    await new Promise((resolve, reject) => {
      genStream.once('error', reject);
      genStream.end(resolve);
    });

    const srcStat = await fsp.stat(bigSrc);
    // 流式原样拷贝（自动处理背压与出错销毁）
    await pipeline(fs.createReadStream(bigSrc), fs.createWriteStream(bigCopy));

    // 流式加工：顺手把日志转成大写写出
    const upperTransform = new Transform({
      transform(chunk, _encoding, callback) {
        callback(null, chunk.toString('utf8').toUpperCase());
      },
    });
    await pipeline(
      fs.createReadStream(bigSrc),
      upperTransform,
      fs.createWriteStream(bigUpper)
    );

    const [srcHash, copyHash, upperHead] = await Promise.all([
      sha256OfFile(bigSrc),
      sha256OfFile(bigCopy),
      fsp.readFile(bigUpper, { encoding: 'utf8' }).then((s) => s.slice(0, 20)),
    ]);

    assert.equal(srcHash, copyHash);
    assert.ok(upperHead.startsWith('INFO USER=BEGINNER'));
    console.log(
      `6. 流式拷贝与转换完成！文件大小: ${(srcStat.size / 1024 / 1024).toFixed(2)} MB，SHA-256 一致: ${srcHash.slice(0, 12)}...`
    );
  } finally {
    // 坑点提醒：清理动作放在 finally 里，确保就算上面断言报错也不会留下临时垃圾文件
    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(tmpDir), false);
    console.log('7. 已自动清理临时实验目录，退出前磁盘干干净净！');
  }
}

main().catch((err) => {
  console.error('实验运行失败:', err);
  process.exitCode = 1;
});

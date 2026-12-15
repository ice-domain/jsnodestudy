/**
 * 实验 1：Node.js 内置 EventEmitter 核心机制、同步性、error 陷阱与监听器管理
 * 运行方式：node 02-nodejs-core/02-events-module/01-event-emitter-basics.js
 */

'use strict';

const { EventEmitter } = require('node:events');

// 1. 基础发布-订阅与“emit 其实是同步执行”的验证
function demoSyncEmitAndOrder() {
  console.log('=== 1. 发布-订阅基本用法与 emit 同步性验证 ===');
  const orderBus = new EventEmitter();

  // 注册普通监听器（按注册顺序依次触发）
  orderBus.on('orderCreated', (order) => {
    console.log(`[监听器 1] 记录订单日志: #${order.id}, 金额 ¥${order.amount}`);
  });

  // once 注册的监听器只会在首次触发时执行一次，之后自动解绑
  orderBus.once('orderCreated', (order) => {
    console.log(`[监听器 2 - once] 发送首单欢迎券给用户 ${order.user}`);
  });

  // prependListener 可以把新监听器“插队”到队列最前面
  orderBus.prependListener('orderCreated', (order) => {
    console.log(`[监听器 0 - prepend] 校验订单 #${order.id} 参数合法性`);
  });

  console.log('准备第 1 次 emit("orderCreated")...');
  orderBus.emit('orderCreated', { id: 'A001', user: 'Alice', amount: 99 });
  console.log('第 1 次 emit() 返回了！（这行在所有监听器之后才打印，证明 emit 是同步的）');

  console.log('\n准备第 2 次 emit("orderCreated")（once 监听器已自动移除）...');
  orderBus.emit('orderCreated', { id: 'A002', user: 'Alice', amount: 199 });
  console.log(`当前 orderCreated 剩余监听器数量: ${orderBus.listenerCount('orderCreated')}`);
}

// 2. 踩坑重点：为什么一定要监听 'error' 事件？
function demoErrorEventTrap() {
  console.log('\n=== 2. error 事件特殊机制：未监听会直接抛异常 ===');
  const riskyEmitter = new EventEmitter();

  // 普通事件无人监听时，emit 只会返回 false，非常安全
  const hasNormalListeners = riskyEmitter.emit('nobodyListens');
  console.log(`emit('nobodyListens') 返回值: ${hasNormalListeners}（不会报错）`);

  // 但 'error' 事件不同：没有任何监听器时，EventEmitter 会直接 throw err！
  try {
    riskyEmitter.emit('error', new Error('数据库连接意外断开'));
  } catch (err) {
    console.log(`[成功捕获未监听的 error 抛出] ${err.message}`);
    console.log('踩坑提醒：如果外面没包 try/catch，整个 Node.js 进程会直接崩溃退出！');
  }

  // 正确姿势：始终为可能出错的实例绑定 'error' 监听器
  const safeEmitter = new EventEmitter();
  safeEmitter.on('error', (err) => {
    console.log(`[safeEmitter error 监听器已接住错误] ${err.message}`);
  });
  safeEmitter.emit('error', new Error('超时重试告警（已被安全处理）'));
}

// 3. 踩坑重点：匿名函数无法 off，以及默认最大监听器阈值管理
function demoRemoveAndMaxListeners() {
  console.log('\n=== 3. 正确移除监听器与内存泄漏阈值意识 ===');
  const bus = new EventEmitter();

  // 错误示范：匿名函数因为对象引用不同，off 时根本删不掉
  bus.on('tick', () => {});
  bus.off('tick', () => {}); // 无效！这是另一个新创建的函数对象
  console.log(`用匿名函数尝试 off 后，tick 监听器数量仍为: ${bus.listenerCount('tick')}`);

  // 正确示范：保存函数引用，用完及时 off
  function onTick(step) {
    console.log(`  收到 tick: ${step}`);
  }
  bus.on('tick', onTick);
  console.log(`绑定具名函数后，tick 监听器数量: ${bus.listenerCount('tick')}`);
  bus.off('tick', onTick);
  console.log(`使用具名函数 off 后，tick 监听器数量: ${bus.listenerCount('tick')}`);

  // 查看默认最大监听器数量（默认 10，超出后会触发 MaxListenersExceededWarning 提醒排查内存泄漏）
  console.log(`EventEmitter 默认最大监听器阈值: ${bus.getMaxListeners()}`);
  bus.setMaxListeners(15);
  console.log(`按业务需要显式调整后的阈值: ${bus.getMaxListeners()}（注意：不要用调大阈值来掩盖忘记 off 的泄漏）`);
}

function main() {
  demoSyncEmitAndOrder();
  demoErrorEventTrap();
  demoRemoveAndMaxListeners();
}

main();

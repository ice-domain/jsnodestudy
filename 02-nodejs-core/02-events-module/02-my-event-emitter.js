/**
 * 实验 2：手写轻量版 MyEventEmitter 并验证三大经典边界坑
 * 覆盖方法：on / prependListener / once / off / emit / removeAllListeners / listenerCount
 * 运行方式：node 02-nodejs-core/02-events-module/02-my-event-emitter.js
 */

'use strict';

const assert = require('node:assert/strict');

class MyEventEmitter {
  constructor() {
    // 用 Object.create(null) 创建纯粹的字典对象，避免原型链上的 toString/constructor 等属性名意外冲突
    this._events = Object.create(null);
  }

  _ensureListener(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError(`监听器必须是函数，收到: ${typeof listener}`);
    }
  }

  on(eventName, listener) {
    this._ensureListener(listener);
    if (!this._events[eventName]) {
      this._events[eventName] = [];
    }
    this._events[eventName].push(listener);
    return this; // 返回 this 以支持链式调用 emitter.on(...).on(...)
  }

  prependListener(eventName, listener) {
    this._ensureListener(listener);
    if (!this._events[eventName]) {
      this._events[eventName] = [];
    }
    this._events[eventName].unshift(listener);
    return this;
  }

  /**
   * 关键坑点 1：once 包装后，如何支持用户在触发前通过原函数引用来 off？
   * 做法：把原函数挂在 wrapper.listener 上，off 时同时比对 fn === listener || fn.listener === listener
   */
  once(eventName, listener) {
    this._ensureListener(listener);

    const wrapper = (...args) => {
      // 必须先解绑再执行原回调，防止原回调内部再次 emit 相同事件导致无限递归
      this.off(eventName, wrapper);
      listener.apply(this, args);
    };

    wrapper.listener = listener;
    return this.on(eventName, wrapper);
  }

  off(eventName, listener) {
    this._ensureListener(listener);
    const list = this._events[eventName];
    if (!list || list.length === 0) return this;

    // 从后往前或找到第一个匹配项移除（与 Node 原生 removeListener 行为一致：每次只移除一个）
    const index = list.findIndex((fn) => fn === listener || fn.listener === listener);
    if (index !== -1) {
      list.splice(index, 1);
      if (list.length === 0) {
        delete this._events[eventName];
      }
    }
    return this;
  }

  emit(eventName, ...args) {
    const list = this._events[eventName];

    // 关键坑点 2：对 'error' 事件的特殊保护，无人监听时必须抛出错误
    if (!list || list.length === 0) {
      if (eventName === 'error') {
        const err = args[0] instanceof Error ? args[0] : new Error(`Unhandled error event: ${String(args[0])}`);
        throw err;
      }
      return false;
    }

    // 关键坑点 3：遍历前必须用 slice() 拷贝一份快照！
    // 为什么？因为 once 监听器或用户在回调里调用 off() 会修改原数组长度，
    // 如果直接原地 for 循环，后面的监听器下标前移就会被意外跳过！
    const snapshot = list.slice();
    for (const fn of snapshot) {
      fn.apply(this, args);
    }
    return true;
  }

  removeAllListeners(eventName) {
    if (eventName === undefined) {
      this._events = Object.create(null);
    } else {
      delete this._events[eventName];
    }
    return this;
  }

  listenerCount(eventName) {
    return this._events[eventName] ? this._events[eventName].length : 0;
  }
}

// === 自包含测试：验证手写实现与边界坑 ===
function runTests() {
  console.log('=== 开始验证手写 MyEventEmitter ===');
  const emitter = new MyEventEmitter();
  const trace = [];

  // 1. 验证 on + prependListener + 传参
  emitter.on('msg', (text) => trace.push(`normal:${text}`));
  emitter.prependListener('msg', (text) => trace.push(`first:${text}`));
  const emitted = emitter.emit('msg', 'hello');
  assert.equal(emitted, true);
  assert.deepEqual(trace, ['first:hello', 'normal:hello']);
  console.log('[通过] 1. on / prependListener / emit 参数传递与顺序正确');

  // 2. 验证 once 触发中自动移除，且不会导致同轮后续监听器被跳过（快照遍历测试）
  const orderLog = [];
  const bus = new MyEventEmitter();
  bus.once('step', () => orderLog.push('once-1'));
  bus.on('step', () => orderLog.push('normal-2'));
  bus.emit('step');
  bus.emit('step');
  assert.deepEqual(orderLog, ['once-1', 'normal-2', 'normal-2']);
  console.log('[通过] 2. once 回调内自我移除不会跳过同轮的 normal-2（slice 快照生效）');

  // 3. 验证 once 未触发前，通过原始函数引用也能成功 off
  let cancelledCalled = false;
  function tempHandler() {
    cancelledCalled = true;
  }
  bus.once('cancelTest', tempHandler);
  assert.equal(bus.listenerCount('cancelTest'), 1);
  bus.off('cancelTest', tempHandler);
  assert.equal(bus.listenerCount('cancelTest'), 0);
  bus.emit('cancelTest');
  assert.equal(cancelledCalled, false);
  console.log('[通过] 3. once 尚未触发前用原始函数引用 off 取消成功（wrapper.listener 生效）');

  // 4. 验证 'error' 无监听时主动抛出异常
  assert.throws(() => {
    bus.emit('error', new Error('模拟未处理错误'));
  }, /模拟未处理错误/);
  console.log('[通过] 4. 无 error 监听器时 emit("error") 正确抛出异常');

  // 5. 验证 removeAllListeners
  bus.removeAllListeners();
  assert.equal(bus.listenerCount('step'), 0);
  assert.equal(bus.emit('step'), false);
  console.log('[通过] 5. removeAllListeners 清空全部监听成功');
}

runTests();

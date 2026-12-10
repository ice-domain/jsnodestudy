/**
 * 实验 1：词法作用域、自由变量查找与闭包实战场景
 * 运行方式：node 01-javascript-core/03-scope-and-closure/01-lexical-scope-and-closure.js
 */

'use strict';

console.log('=== 1. 自由变量查找与动态 this 的区别 ===');

const level = '全局 level';

function createInspector() {
  const level = 'createInspector 词法外层 level';

  return {
    level: '对象自身的 level 属性',
    inspect() {
      // 自由变量 level 没有在 inspect 内定义，引擎按“代码写在哪里”去找外层词法作用域
      // 所以这里拿到的是 createInspector 里的 level，而不是全局的，也不是对象属性
      console.log('自由变量 level =', level);
      // 而 this.level 是动态绑定，谁点出 inspect() 就指向谁
      console.log('动态 this.level =', this.level);
    },
  };
}

const inspector = createInspector();
inspector.inspect();

// 踩过的坑：把方法单独取出来调用时，this 会丢失，但闭包捕获的自由变量完全不受影响！
const detachedInspect = inspector.inspect;
try {
  detachedInspect();
} catch (err) {
  console.log('解绑后直接调用 this 为 undefined 导致报错:', err.name, '-', err.message);
}

console.log('\n=== 2. 闭包私有状态与多个实例隔离 ===');

function createCounter(initialValue = 0) {
  // count 躲在 createCounter 内部，外部代码无法直接 counter.count = 999 篡改
  let count = initialValue;

  return {
    increment(step = 1) {
      count += step;
      return count;
    },
    decrement(step = 1) {
      count -= step;
      return count;
    },
    getValue() {
      return count;
    },
  };
}

const counterA = createCounter(10);
const counterB = createCounter(100);

console.log('counterA 加 5:', counterA.increment(5)); // 15
console.log('counterA 减 2:', counterA.decrement(2)); // 13
// 每次调用 createCounter 都会创建全新的词法环境，所以 counterB 和 counterA 互不干扰
console.log('counterB 当前值:', counterB.getValue()); // 100

console.log('\n=== 3. 同一个外层函数返回多个函数：共享同一个闭包环境 ===');

function createWallet(owner) {
  let balance = 0;
  return {
    deposit(amount) {
      balance += amount;
      console.log(`[${owner}] 存入 ${amount}，余额: ${balance}`);
    },
    withdraw(amount) {
      if (amount > balance) {
        console.log(`[${owner}] 余额不足，当前仅剩: ${balance}`);
        return;
      }
      balance -= amount;
      console.log(`[${owner}] 取出 ${amount}，余额: ${balance}`);
    },
  };
}

const wallet = createWallet('初学者小明');
wallet.deposit(50);
wallet.withdraw(20);
wallet.withdraw(100);

console.log('\n=== 4. 实战场景 A：函数工厂 & 轻量级记忆化缓存 (Memoize) ===');

function createLogger(moduleName) {
  // 提前把 moduleName 锁在闭包里，后续调用省去重复传参
  return (message) => {
    console.log(`[${moduleName}] ${message}`);
  };
}

const authLog = createLogger('AUTH');
authLog('用户登录成功');

function memoize(fn) {
  // cache 对象被返回的新函数长期引用，不会每次调用都清空
  const cache = new Map();
  return function memoized(...args) {
    const key = JSON.stringify(args);
    if (cache.has(key)) {
      console.log(`命中缓存 key=${key}`);
      return cache.get(key);
    }
    const result = fn(...args);
    cache.set(key, result);
    console.log(`首次计算 key=${key} -> ${result}`);
    return result;
  };
}

const cachedSquare = memoize((n) => n * n);
cachedSquare(9);
cachedSquare(9); // 第二次直接走闭包里的 cache

console.log('\n=== 5. 实战场景 B：防抖函数 (Debounce) ===');

function debounce(fn, delayMs) {
  // timerId 必须放在闭包里，如果放在返回函数内部，每次触发都会被重置成 null！
  let timerId = null;
  return function debounced(...args) {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    timerId = setTimeout(() => {
      timerId = null;
      fn(...args);
    }, delayMs);
  };
}

const searchInput = debounce((keyword) => {
  console.log(`防抖真正发起搜索请求: "${keyword}"`);
}, 40);

// 模拟用户快速连续敲字，前两次会被 clearTimeout 取消，只有最后一次真正执行
searchInput('j');
searchInput('js');
searchInput('js closure');

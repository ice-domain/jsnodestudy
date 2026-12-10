/**
 * 实验 2：Proxy / Reflect 与迭代器（Iterator）、生成器（Generator）
 * 运行方式：node 01-javascript-core/04-es6-plus-features/02-proxy-reflect-iterator-generator.js
 */

'use strict';

console.log('=== 1. Proxy + Reflect：字段校验与为什么要传 receiver ===');

const baseUser = {
  firstName: '张',
  lastName: '三',
  _secret: '内部调试标记',
  get fullName() {
    // 注意这里的 this：如果不传 receiver，直接 target[prop] 会导致 this 指向原对象而非代理/子对象
    return `${this.firstName}${this.lastName}`;
  },
};

const userProxy = new Proxy(baseUser, {
  get(target, prop, receiver) {
    if (typeof prop === 'string' && prop.startsWith('_')) {
      throw new Error(`禁止直接访问私有约定字段 "${prop}"`);
    }
    // 为什么用 Reflect.get(target, prop, receiver)：
    // 保证触发 getter 时，里面的 this 依然指向代理（或者继承它的子对象），遵循完整的原型/代理链
    return Reflect.get(target, prop, receiver);
  },

  set(target, prop, value, receiver) {
    if (prop === 'age') {
      if (typeof value !== 'number' || value < 0 || value > 150) {
        throw new TypeError(`age 必须是 0~150 的数字，收到: ${value}`);
      }
    }
    // 踩过的坑：严格模式下 Proxy 的 set 必须返回真值（Reflect.set 返回 boolean），
    // 如果忘了 return true，赋值虽发生但引擎会抛 TypeError！
    return Reflect.set(target, prop, value, receiver);
  },
});

// 创建一个继承自 userProxy 的子对象，验证 Reflect.get 中 receiver 的作用
const subUser = Object.create(userProxy);
Object.defineProperty(subUser, 'firstName', { value: '李', enumerable: true });
Object.defineProperty(subUser, 'lastName', { value: '四', enumerable: true });

console.log('userProxy.fullName:', userProxy.fullName);
console.log('subUser.fullName (依赖 receiver 正确绑定):', subUser.fullName);

userProxy.age = 22;
console.log('校验通过后设置 age:', userProxy.age);

try {
  userProxy.age = -5;
} catch (err) {
  console.log('拦截非法 age 写入:', err.name, '-', err.message);
}

try {
  console.log(userProxy._secret);
} catch (err) {
  console.log('拦截私有约定字段读取:', err.message);
}

console.log('\n=== 2. 手写可迭代协议：[Symbol.iterator] 让对象支持 for...of ===');

function createRange(start, end) {
  return {
    [Symbol.iterator]() {
      let current = start;
      return {
        next() {
          if (current <= end) {
            return { value: current++, done: false };
          }
          return { value: undefined, done: true };
        },
      };
    },
  };
}

const range1to5 = createRange(1, 5);
console.log('展开运算符消费自定义可迭代对象:', [...range1to5]);

const collected = [];
for (const n of range1to5) {
  collected.push(n * 10);
}
console.log('for...of 消费自定义可迭代对象:', collected);

console.log('\n=== 3. 生成器（Generator）：惰性求值与双向通信 ===');

// 惰性无限斐波那契数列：如果不取值就不会算下一个，不会把内存撑爆
function* fibonacci() {
  let prev = 0;
  let curr = 1;
  while (true) {
    yield curr;
    [prev, curr] = [curr, prev + curr];
  }
}

function take(iterable, limit) {
  const result = [];
  for (const item of iterable) {
    result.push(item);
    if (result.length >= limit) break; // break 会提前结束消费，不会无限循环
  }
  return result;
}

console.log('从无限生成器按需取前 8 项斐波那契数:', take(fibonacci(), 8));

// 演示 next(val) 向暂停的 yield 位置传回数据（这也是早年 co 库模拟 async/await 的原理）
function* interactiveFlow() {
  const step1 = yield '请问你的名字是？';
  const step2 = yield `你好 ${step1}，今天想学什么？`;
  return `学习计划已确认：${step1} -> ${step2}`;
}

const flow = interactiveFlow();
// 第一次调用 next() 启动生成器跑到第一个 yield 暂停，传参会被忽略
console.log('第1步返回:', flow.next());
console.log('第2步传参并推进:', flow.next('小明'));
console.log('第3步传参并结束:', flow.next('Generator 原理'));

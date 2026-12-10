/**
 * 实验 1：Class 进阶、解构赋值陷阱与 Symbol
 * 运行方式：node 01-javascript-core/04-es6-plus-features/01-class-destructuring-symbol.js
 */

'use strict';

console.log('=== 1. Class 进阶：私有字段 #、静态成员与原型方法特性 ===');

class BankAccount {
  // #balance 是语法级私有字段，外部和子类都无法直接读取或篡改
  #balance = 0;
  static bankName = 'Node 初学者银行';

  constructor(owner, initialDeposit = 0) {
    this.owner = owner;
    if (initialDeposit > 0) {
      this.#balance = initialDeposit;
    }
  }

  deposit(amount) {
    if (amount <= 0) {
      throw new Error('存款金额必须大于 0');
    }
    this.#balance += amount;
    return this.#balance;
  }

  getBalance() {
    return this.#balance;
  }

  static describeBank() {
    return `欢迎来到 ${this.bankName}`;
  }
}

class VipAccount extends BankAccount {
  constructor(owner, initialDeposit, level) {
    // 踩过的坑：在子类 constructor 里必须先调用 super()，才能使用 this
    super(owner, initialDeposit);
    this.level = level;
  }

  getVipSummary() {
    // 子类也无法直接读父类的 this.#balance，只能通过父类暴露的方法读取
    return `[${this.level}] ${this.owner} 当前余额: ${this.getBalance()}`;
  }
}

console.log(BankAccount.describeBank());
const vip = new VipAccount('小明', 500, '黄金会员');
vip.deposit(200);
console.log(vip.getVipSummary());

// 验证 class 方法默认不可枚举（与手动挂在 prototype 上的普通函数不同）
console.log('实例可枚举属性:', Object.keys(vip));
console.log('原型上 deposit 是否可枚举:', Object.getOwnPropertyDescriptor(BankAccount.prototype, 'deposit').enumerable);

// 验证 class 必须通过 new 调用
try {
  BankAccount('小红', 100);
} catch (err) {
  console.log('不用 new 直接调用 class 报错:', err.name, '-', err.message);
}

console.log('\n=== 2. 解构赋值与常见默认值坑 ===');

const apiResponse = {
  id: 42,
  nickname: null,
  // role 缺失，也就是 undefined
  // profile 也缺失
};

// 踩过的坑：nickname 是 null，不会触发默认值；只有严格等于 undefined 的 role 才会触发默认值！
// 另外嵌套解构 profile 时，必须给外层 `= {}` 兜底，否则读取 undefined.city 会直接崩溃
const {
  id: userId,
  nickname = '匿名用户',
  role = 'guest',
  profile: { city = '未填写城市' } = {},
} = apiResponse;

console.log({ userId, nickname, role, city });

// 数组解构跳过元素与剩余参数，以及交换两个变量
const [first, , third, ...others] = [10, 20, 30, 40, 50];
console.log({ first, third, others });

let left = 'A';
let right = 'B';
[left, right] = [right, left];
console.log('解构交换后:', { left, right });

console.log('\n=== 3. Symbol：防冲突唯一键 & 内置协议定制 ===');

const idSymbol1 = Symbol('uid');
const idSymbol2 = Symbol('uid');
console.log('同描述的两个 Symbol 是否相等:', idSymbol1 === idSymbol2); // false

const INTERNAL_TOKEN = Symbol('internalToken');

class MiniPlugin {
  constructor(name) {
    this.name = name;
    // 用 Symbol 存内部元信息，不会和外部业务字段 name/token 撞车，也不会被 JSON.stringify 泄漏出去
    this[INTERNAL_TOKEN] = 'secret-xyz';
  }

  // 定制 Object.prototype.toString.call(plugin) 的返回值
  get [Symbol.toStringTag]() {
    return 'MiniPlugin';
  }
}

const plugin = new MiniPlugin('logger');
console.log('Object.keys 看不到 Symbol 键:', Object.keys(plugin));
console.log('JSON.stringify 也会跳过 Symbol 键:', JSON.stringify(plugin));
console.log('Object.getOwnPropertySymbols 可以查看:', Object.getOwnPropertySymbols(plugin));
console.log('自定义 Symbol.toStringTag 效果:', Object.prototype.toString.call(plugin));

/**
 * 实验 2：原型、原型链、手写模拟 new 与 ES6 class 继承对照
 * 运行方式：node 01-javascript-core/02-types-and-prototypes/02-prototype-and-inheritance.js
 */

'use strict';

console.log('=== 1. 构造函数、prototype 与原型链指针关系 ===');

function Learner(name, week) {
  this.name = name;
  this.week = week;
}

// 把方法挂在 Learner.prototype 上，所有实例共享同一份函数，省内存
Learner.prototype.introduce = function introduce() {
  return `大家好，我是 ${this.name}，正在学第 ${this.week} 周内容。`;
};

const alice = new Learner('Alice', 1);
console.log(alice.introduce());

// 为什么用 Object.getPrototypeOf：比直接访问 __proto__ 更规范（__proto__ 只是历史遗留访问器）
const aliceProto = Object.getPrototypeOf(alice);
console.log('alice 的原型 === Learner.prototype:', aliceProto === Learner.prototype);
console.log('Learner.prototype.constructor === Learner:', Learner.prototype.constructor === Learner);
console.log(
  '原型链终点 Object.getPrototypeOf(Object.prototype):',
  Object.getPrototypeOf(Object.prototype)
);

console.log('\n=== 2. 顺着原型链找属性 & 自身属性遮蔽 ===');

// Object.hasOwn 只看对象自己身上有没有，不会顺着原型链往上找
console.log('alice 自身是否有 name:', Object.hasOwn(alice, 'name'));
console.log('alice 自身是否有 introduce:', Object.hasOwn(alice, 'introduce'));
console.log('alice 原型链上能否访问 toString:', typeof alice.toString === 'function');

console.log('\n=== 3. 手写一个简化版 myNew，理解 new 到底做了什么 ===');

function myNew(ConstructorFn, ...args) {
  // 步骤1：创建一个空对象，并把它的 [[Prototype]] 指向构造函数的 prototype
  const instance = Object.create(ConstructorFn.prototype);
  // 步骤2：把构造函数里的 this 绑到这个新对象上并执行
  const result = ConstructorFn.apply(instance, args);
  // 步骤3：如果构造函数自己返回了一个非 null 对象（或函数），就用它；否则返回新创建的 instance
  const isObjectOrFn =
    result !== null && (typeof result === 'object' || typeof result === 'function');
  return isObjectOrFn ? result : instance;
}

const bob = myNew(Learner, 'Bob', 1);
console.log('myNew 创建的实例:', bob.introduce());
console.log('bob instanceof Learner:', bob instanceof Learner);

console.log('\n=== 4. ES6 class 继承底层依然是原型链 ===');

class Animal {
  constructor(name) {
    this.name = name;
  }

  speak() {
    return `${this.name} 发出声音`;
  }
}

class Dog extends Animal {
  constructor(name, breed) {
    // 踩过的坑：子类构造器里必须先调 super() 才能使用 this，否则直接报 ReferenceError
    super(name);
    this.breed = breed;
  }

  speak() {
    return `${super.speak()} -> 汪汪（${this.breed}）`;
  }
}

const puppy = new Dog('豆豆', '柯基');
console.log(puppy.speak());
console.log('puppy 原型 === Dog.prototype:', Object.getPrototypeOf(puppy) === Dog.prototype);
console.log(
  'Dog.prototype 的原型 === Animal.prototype:',
  Object.getPrototypeOf(Dog.prototype) === Animal.prototype
);
console.log('puppy instanceof Animal:', puppy instanceof Animal);

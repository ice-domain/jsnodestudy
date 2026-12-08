/**
 * 实验 1：原始类型 vs 引用类型、类型检测与隐式转换陷阱
 * 运行方式：node 01-javascript-core/02-types-and-prototypes/01-types-and-coercion.js
 */

'use strict';

console.log('=== 1. 原始类型按值复制 vs 引用类型按地址共享 ===');

let a = 100;
let b = a;
b = 200;
console.log('原始类型赋值后 -> a:', a, ', b:', b); // a 依然是 100

const user1 = {
  name: '小明',
  skills: ['JS'],
};
const user2 = user1; // 这里只是复制了对象在堆里的“门牌号”，两者指向同一个对象
user2.name = '小红';
console.log('直接赋值修改后 -> user1.name:', user1.name, ', user2.name:', user2.name);

// 踩过的坑：扩展运算符 { ...user1 } 只是浅拷贝，第二层数组 skills 依然共享引用！
const shallowCopy = { ...user1 };
shallowCopy.skills.push('Node.js');
console.log('浅拷贝改嵌套数组 -> user1.skills:', user1.skills);

// 为什么用 structuredClone：Node 原生支持深拷贝，嵌套对象也会分配新的堆空间
const deepCopy = structuredClone(user1);
deepCopy.skills.push('TypeScript');
console.log('深拷贝互不影响 -> user1.skills:', user1.skills, ', deepCopy.skills:', deepCopy.skills);

console.log('\n=== 2. 准确判断数据类型 ===');

const samples = [
  42,
  'hello',
  true,
  undefined,
  null,
  Symbol('id'),
  10n,
  [1, 2, 3],
  { key: 'value' },
  new Date(),
  () => {},
];

function getExactType(value) {
  // Object.prototype.toString.call 返回 "[object Type]"，截取后就是精确类型名
  return Object.prototype.toString.call(value).slice(8, -1);
}

for (const item of samples) {
  console.log(
    `值=${String(item).padEnd(16)} | typeof=${(typeof item).padEnd(9)} | 精确类型=${getExactType(item)}`
  );
}

console.log('\n=== 3. 常见隐式类型转换陷阱 ===');

// + 号遇到字符串就会走拼接；- 号没有字符串拼接语义，只能把两边硬转成数字
console.log("'5' + 3 =", '5' + 3); // "53"
console.log("'5' - 3 =", '5' - 3); // 2
console.log('true + 1 =', true + 1); // 2（true 转成 1）
console.log('null + 1 =', null + 1); // 1（null 转数字是 0）
console.log('undefined + 1 =', undefined + 1); // NaN（undefined 转数字是 NaN）

// 为什么 [] == ![] 是 true（面试和日常坑王）：
// 1. ![] 先求值，空数组是对象（truthy），取反成 false
// 2. 变成 [] == false，false 转数字 0 -> [] == 0
// 3. [] 调用 toString() 变成 "" -> "" == 0 -> "" 转数字 0 -> 0 == 0 -> true
console.log('[] == ![]:', [] == ![]);
console.log('[] === ![]:', [] === ![]); // 严格相等不做隐式转换，直接 false

// NaN 是唯一一个连自己都不等于自己的特殊数字值
console.log('NaN === NaN:', NaN === NaN);
console.log('Number.isNaN(NaN):', Number.isNaN(NaN));
// 注意全局 isNaN("abc") 会先转数字再判断，容易误判；推荐用 Number.isNaN
console.log('全局 isNaN("abc") vs Number.isNaN("abc"):', isNaN('abc'), Number.isNaN('abc'));

console.log('\n=== 4. 推荐写法：显式转换 + Object.hasOwn ===');
const inputPrice = '19.9';
const parsedPrice = Number(inputPrice);
console.log('显式转数字:', parsedPrice, '是否有效数字:', Number.isFinite(parsedPrice));

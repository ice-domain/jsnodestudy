# 02 类型与对象：原始类型、类型转换陷阱与原型链继承

> 学习日期：2026-12-08（第 1 周 - 第 1 次课）

## 我的疑问

写业务代码时经常碰到一些“看起来像灵异事件”的现象，我一开始非常困惑：
1. 为什么 `typeof null` 会返回 `"object"`，而判断数组用 `typeof []` 也是 `"object"`？那我到底该怎么准确区分类型？
2. 为什么 `'5' + 3` 是 `'53'`，而 `'5' - 3` 却是 `2`？`[] == ![]` 居然还是 `true`？
3. JavaScript 里明明有 `class` 关键字了，为什么大家还老说“JS 底层是基于原型链（Prototype）的继承”，`__proto__` 和 `prototype` 到底谁是谁？

## 我的理解

1. **原始类型 vs 引用类型**
   - **原始类型（Primitive）**：`string`、`number`、`boolean`、`undefined`、`null`、`symbol`、`bigint`（共 7 种）。它们按值传递（赋值会拷贝一份新值），本身不可变。
   - **引用类型（Object）**：普通对象、数组、函数、Date、RegExp 等。变量里存的是**堆内存里的地址指针**，赋值只是多了一个人拿着同一个地址，所以改一个会影响另一个。
   - **类型检测三件套**：
     - `typeof` 适合测除 `null` 之外的原始类型和 `function`（`typeof null === 'object'` 是历史遗留 bug）。
     - `Array.isArray(x)` 专门测数组。
     - `Object.prototype.toString.call(x)` 最稳，能精确返回 `[object Null]`、`[object Array]`、`[object Date]` 等。
2. **隐式类型转换规律**
   - `+` 号只要有一边是字符串，就会偏向做**字符串拼接**；`-`、`*`、`/`、`==` 比较时，会倾向于先转成**数字（ToNumber）**。
   - 对象参与转换时，引擎会按规则先找 `[Symbol.toPrimitive]`，没有就依次调用 `valueOf()` 和 `toString()` 尝试拿到原始值。
   - 所以记住两条保命原则：**判断相等一律用 `===`**，**需要转换就用 `Number()` / `String()` / `Boolean()` 显式转**。
3. **原型、原型链与继承机制**
   - **构造函数 `Fn.prototype`**：这是函数独有的属性，存放“将来通过 `new Fn()` 创建出来的实例要共享的方法和属性”。
   - **实例的原型指针（`Object.getPrototypeOf(obj)`，以前常写 `obj.__proto__`）**：每个对象内部都有一个 `[[Prototype]]` 链接，指向它“老爹”的 `prototype`。
   - **原型链查找**：访问 `obj.foo` 时，先找 `obj` 自己身上有没有；没有就顺着 `[[Prototype]]` 一级级往上找，直到 `Object.prototype`，再往上就是 `null`（终点）。
   - **ES6 `class` 的本质**：`class` 和 `extends` 只是更干净、更不容易写错的**语法糖**，底层依然是通过 `Object.setPrototypeOf` 把子类原型、子类构造函数静态链和父类连起来。

## 代码实验

本次写了两个实验脚本：
- [01-types-and-coercion.js](./01-types-and-coercion.js)：对比原始值拷贝与对象引用共享（浅拷贝 vs 深拷贝）、`typeof` / `Object.prototype.toString.call` 检测方式，以及常见隐式类型转换陷阱。
- [02-prototype-and-inheritance.js](./02-prototype-and-inheritance.js)：拆解构造函数、`prototype`、`Object.getPrototypeOf`、`constructor` 的三角关系，手写一次简化的 `new` 过程，并对比组合继承与 ES6 `class extends` 的原型链结果。

运行命令：

```bash
node 01-javascript-core/02-types-and-prototypes/01-types-and-coercion.js
node 01-javascript-core/02-types-and-prototypes/02-prototype-and-inheritance.js
```

## 踩坑

1. **直接写 `const copy = obj` 或只用 `{ ...obj }` 改嵌套属性**：浅拷贝只复制第一层属性，里面嵌套的对象还是共用同一份堆内存地址。现在知道遇到多层嵌套对象可以用 `structuredClone()`（Node 17+ 原生自带）做深拷贝。
2. **用 `==` 判空或判 0**：`0 == ''`、`'' == false`、`null == undefined` 都是 `true`，非常容易放过边界情况；改成 `===` 和显式的 `val == null`（仅同时检查 `null` 和 `undefined` 时才考虑）后心里踏实很多。
3. **用 `for...in` 遍历对象没过滤原型属性**：如果谁不小心往 `Object.prototype` 上挂了属性，`for...in` 会把原型链上的可枚举属性也扫出来。自己只关心对象本身数据时，用 `Object.keys(obj)` 或 `Object.hasOwn(obj, key)` 更安全。

## 小结

今天彻底分清了“栈上存值还是存地址”的差异，也明白了 `==` 隐式转换和原型链查找背后的那套固定规则。以后写代码尽量避开隐式转换和直接改 `__proto__`，用 `===`、`Object.getPrototypeOf` 和 `class` 就能少踩一大半坑。

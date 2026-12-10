# 04 ES6+ 进阶：Class、解构赋值、Symbol / Proxy / Reflect 与生成器

> 学习日期：2026-12-10（第 1 周 - 第 2 次课）

## 我的疑问

平时写 JS 已经天天用 `class` 和解构了，但再往后看框架源码和面试题时，老看到 `Symbol`、`Proxy`、`Reflect` 和 `function*`（生成器），我就很迷糊：
1. ES6 的 `class` 既然只是原型链的语法糖，那它和普通构造函数有什么不能替代的规矩？私有字段 `#prop` 真的安全吗？
2. 已经有字符串属性名了，为什么还要搞一个永远不会相等的 `Symbol`？`Proxy` 拦截对象操作时，为什么大家总建议搭配 `Reflect` 一起用，直接写 `target[key]` 不行吗？
3. 迭代器（Iterator）和生成器（Generator）看起来好绕，`for...of` 底层到底干了什么？现在都有 `async/await` 了，学 `Generator` 还有用吗？

## 我的理解

1. **Class 进阶与解构赋值**
   - **`class` 的本质与严格规定**：底层还是原型链，但 `class` 强制了几个好习惯——内部默认严格模式、必须用 `new` 调用（直接调用会报错）、方法挂在原型上且不可枚举、支持 `static` 静态方法/属性和真正的私有字段 `#field`（在类外部和子类都直接访问不到）。
   - **解构赋值（Destructuring）**：从数组（按位置）或对象（按属性名）里“按图索骥”拆出变量，支持重命名（`{ name: userName }`）、默认值（只有值为 `undefined` 时才生效！`null` 不会触发默认值）以及剩余运算符 `...rest`。
2. **`Symbol`：独一无二的标签与内置协议钩子**
   - `Symbol('desc')` 每次调用都生成一个全局唯一的值，最适合做**不会和别人撞车的属性名**（而且 `for...in`、`Object.keys`、`JSON.stringify` 默认都会跳过它）。
   - JS 还预留了一批“知名符号（Well-known Symbols）”，比如 `Symbol.iterator`、`Symbol.toStringTag`、`Symbol.toPrimitive`，相当于语言留给开发者的**自定义扩展接口**。
3. **`Proxy` 与 `Reflect`：给对象加一层“门卫”**
   - `Proxy(target, handler)` 可以拦截对象的各种底层操作（读属性 `get`、写属性 `set`、`in` 判断 `has`、删属性 `deleteProperty` 等），Vue 3 响应式、数据校验、只读视图都是靠它实现的。
   - **`Reflect` 为什么和 `Proxy` 成对出现**：`Reflect` 把对象操作（`Reflect.get`、`Reflect.set` 等）统一变成了函数调用，返回布尔值表示成败；更重要的是 `Reflect.get(target, prop, receiver)` 可以把正确的 `this`（`receiver`）传给原型或 `getter`，避免继承场景下 `this` 指偏。
4. **迭代器（Iterator）与生成器（Generator）**
   - **可迭代协议**：只要一个对象身上有 `[Symbol.iterator]()` 方法，并且调用它能返回一个带 `.next()`（返回 `{ value, done }`）的迭代器对象，它就能被 `for...of`、`...展开运算符`、数组解构消费。
   - **生成器 `function*`**：写手写 `{ next() ... }` 状态机太麻烦了，生成器函数用 `yield` 关键字让你像写同步代码一样**暂停和恢复执行**，调用它直接返回一个既符合迭代器协议又符合可迭代协议的对象。而且它还是后来 `async/await` 协程思想的鼻祖，在需要**惰性求值**（比如无限序列、分页按需拉取）时依然非常香。

## 代码实验

本次写了两个独立脚本来做验证：
- [01-class-destructuring-symbol.js](./01-class-destructuring-symbol.js)：演示 `class` 的私有字段 `#`、`static`、继承 `super`，解构赋值在 `null` vs `undefined` 默认值上的坑，以及 `Symbol` 防属性冲突与 `Symbol.toStringTag` 定制对象标签。
- [02-proxy-reflect-iterator-generator.js](./02-proxy-reflect-iterator-generator.js)：演示 `Proxy` + `Reflect` 实现属性校验与正确的 `getter` `this` 绑定，手写一个支持 `for...of` 的自定义区间对象，并用 `function*` 生成器实现惰性斐波那契数列与双向 `next(val)` 传值。

运行命令：

```bash
node 01-javascript-core/04-es6-plus-features/01-class-destructuring-symbol.js
node 01-javascript-core/04-es6-plus-features/02-proxy-reflect-iterator-generator.js
```

## 踩坑

1. **解构默认值碰到 `null` 失灵**：我以前以为后端返回 `{ age: null }` 时，`const { age = 18 } = data` 会把 `age` 兜底成 `18`，结果解构出来居然还是 `null`！记住：**ES6 解构默认值和函数默认参数一样，只在严格等于 `=== undefined` 时才触发**。
2. **解构嵌套属性时外层缺失直接崩溃**：比如 `const { profile: { city } } = user`，如果 `user.profile` 是 `undefined`，直接报 `TypeError`。必须给外层也加空对象兜底：`const { profile: { city = '未知' } = {} } = user`。
3. **在 `Proxy` 的 `set` trap 里忘记 `return true`**：在 `'use strict'` 严格模式下，如果 `Proxy` 的 `set` 拦截器没有返回真值（`return true` 或 `return Reflect.set(...)`），哪怕你明明已经把值改成功了，JS 引擎也会直接抛出 `TypeError: 'set' on proxy: trap returned falsy`。
4. **试图把 `for...of` 用在普通对象上，或者把 `JSON.stringify` 用在 `Symbol` 属性上**：普通 `{ a: 1 }` 默认没有 `[Symbol.iterator]`，不能直接 `for...of`；而以 `Symbol` 为键的属性在 `Object.keys()` 和 `JSON.stringify()` 里都会隐身，需要 `Reflect.ownKeys()` 或 `Object.getOwnPropertySymbols()` 才能看见。

## 小结

ES6+ 的这几块特性各有明确分工：`class` 和解构让面向对象与取值语法更安全直观，`Symbol` 解决了键名冲突并打开了语言协议钩子，`Proxy + Reflect` 提供了元编程级别的拦截能力，而迭代器与生成器则用统一协议把“按需产出数据”和“可暂停的函数”串联了起来。把它们配合起来看，后面读 Node.js 生态库和现代框架源码会顺畅很多。

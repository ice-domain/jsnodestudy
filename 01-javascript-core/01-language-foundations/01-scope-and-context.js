/**
 * 实验 1：变量作用域、执行上下文与执行栈
 * 运行方式：node 01-javascript-core/01-language-foundations/01-scope-and-context.js
 */

'use strict';

console.log('=== 1. 变量提升与暂时性死区 (TDZ) ===');

// var 在创建执行上下文时已经声明并默认赋值为 undefined，所以不会报错，但容易埋下逻辑 bug
console.log('hoistedVar 声明前访问:', hoistedVar);
var hoistedVar = '我是 var 变量';
console.log('hoistedVar 声明后访问:', hoistedVar);

// 为了验证 let 的暂时性死区，这里把外层同名变量放进函数里对比
const outerName = '外层 outerName';
function testTDZ() {
  try {
    // 踩过的坑：我原本以为这里会打印外层的 outerName，
    // 但因为下面有一句 let outerName，整个块都被绑定了内层名称，提前访问会直接触发 TDZ 报错！
    console.log(outerName);
  } catch (err) {
    console.log('TDZ 捕获报错:', err.name, '-', err.message);
  }
  let outerName = '内层 let outerName';
  console.log('let 声明后正常访问:', outerName);
}
testTDZ();

console.log('\n=== 2. 词法作用域（看定义位置，不看调用位置） ===');

const globalLabel = '全局标签';

function printLabel() {
  // printLabel 是在全局定义的函数，它的外层作用域固定指向全局，而不是调用它的函数内部
  console.log('printLabel 读取到的 globalLabel =', globalLabel);
}

function callerScope() {
  const globalLabel = 'callerScope 局部标签';
  // 虽然在 callerScope 里调用，但 printLabel 还是会去自己“出生”的地方找变量
  printLabel();
}
callerScope();

console.log('\n=== 3. 经典的 var vs let 循环作用域对比 ===');

const varCallbacks = [];
for (var i = 0; i < 3; i++) {
  // 为什么这里最后全输出 3：var 没有块级作用域，3 次循环共用同一个 i
  varCallbacks.push(() => i);
}
console.log('var 循环回调结果:', varCallbacks.map((fn) => fn()));

const letCallbacks = [];
for (let j = 0; j < 3; j++) {
  // let 每次循环都会生成新的块级词法环境，每个箭头函数捕获的都是当次的 j
  letCallbacks.push(() => j);
}
console.log('let 循环回调结果:', letCallbacks.map((fn) => fn()));

console.log('\n=== 4. 执行栈 (Call Stack) 压栈与弹栈演示 ===');

function stepOne() {
  console.log('-> 进入 stepOne（压栈）');
  stepTwo();
  console.log('<- 离开 stepOne（恢复执行并即将弹栈）');
}

function stepTwo() {
  console.log('  -> 进入 stepTwo（压栈）');
  stepThree();
  console.log('  <- 离开 stepTwo（恢复执行并即将弹栈）');
}

function stepThree() {
  console.log('    -> 进入 stepThree（到达最内层，准备逐层弹栈）');
}

stepOne();

console.log('\n=== 5. 执行栈上限观察（捕获可控的栈溢出） ===');

let stackDepth = 0;
function probeStackDepth() {
  stackDepth += 1;
  return probeStackDepth();
}

try {
  probeStackDepth();
} catch (err) {
  // 这里用 try/catch 接住，避免进程直接崩溃，方便观察当前环境的调用栈深度上限
  console.log(`捕获到 ${err.name}: ${err.message}，本次最大递归层数约为 ${stackDepth}`);
}

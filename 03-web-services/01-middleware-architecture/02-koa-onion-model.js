/**
 * 实验 02：手写迷你 Koa 洋葱模型（compose 核心源码解析，零第三方依赖）
 *
 * 运行：node 03-web-services/01-middleware-architecture/02-koa-onion-model.js
 *
 * 演示内容：
 * 1. 核心 compose(middlewares) 的 Promise 递归实现（约 20 行）
 * 2. 标准洋葱模型进出顺序 + await next() 精准统计异步总耗时
 * 3. 外层 try { await next(); } catch (err) 优雅接住内层异步错误
 * 4. 常见踩坑：忘记 await next() 导致洋葱提前退出 & 重复调用 next() 报错
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 复刻 Koa 核心库 koa-compose 的实现
 * 把中间件数组 [m1, m2, m3] 串成一个嵌套的 Promise 调用链
 */
function compose(middlewares) {
  return function composed(ctx) {
    // 记录目前执行到的最大索引，防止同一个中间件不小心调用两次 next()
    let index = -1;

    function dispatch(i) {
      if (i <= index) {
        return Promise.reject(new Error('next() called multiple times（不能重复调用 next）'));
      }
      index = i;

      const fn = middlewares[i];
      if (!fn) {
        // 走到洋葱最中心了，返回一个已完成的 Promise，开始层层往外退
        return Promise.resolve();
      }

      try {
        // 关键！无论用户写的是普通函数还是 async 函数，都用 Promise.resolve 包一层，
        // 并且把下一次调度 () => dispatch(i + 1) 当作 next 传进去
        return Promise.resolve(fn(ctx, () => dispatch(i + 1)));
      } catch (err) {
        // 同步 throw 也转成 rejected Promise，方便外层用 try/catch 统一接住
        return Promise.reject(err);
      }
    }

    return dispatch(0);
  };
}

class MiniKoa {
  constructor() {
    this.middlewares = [];
  }

  use(fn) {
    this.middlewares.push(fn);
    return this;
  }

  async handle(initialCtx = {}) {
    const ctx = {
      status: 200,
      body: null,
      logs: [],
      ...initialCtx,
    };
    const fn = compose(this.middlewares);
    await fn(ctx);
    return ctx;
  }
}

async function demo1NormalOnion() {
  console.log('=== 实验 A：标准洋葱模型 + 精准异步耗时 ===');
  const app = new MiniKoa();

  // 第 1 层（最外层）：日志 & 计时 & 统一错误兜底
  app.use(async (ctx, next) => {
    const start = Date.now();
    ctx.logs.push('M1 进（开始计时）');

    await next(); // 真正等内层所有异步操作都跑完才继续往下走！

    const cost = Date.now() - start;
    ctx.logs.push(`M1 出（真实总耗时=${cost}ms，最终状态=${ctx.status}）`);
  });

  // 第 2 层（中间层）：给响应加统一结构
  app.use(async (ctx, next) => {
    ctx.logs.push('M2 进（准备进入业务）');
    await next();
    ctx.logs.push('M2 出（统一包装响应体）');
    ctx.body = { ok: true, data: ctx.body };
  });

  // 第 3 层（最内层/洋葱芯）：模拟 60ms 异步业务查询
  app.use(async (ctx) => {
    ctx.logs.push('M3 芯（开始 60ms 异步查询）');
    await sleep(60);
    ctx.body = { user: '小明' };
    ctx.logs.push('M3 芯（查询完成）');
  });

  const ctx = await app.handle();
  console.log('执行轨迹:\n  ' + ctx.logs.join('\n  '));
  console.log('最终响应:', JSON.stringify(ctx.body));
}

async function demo2AsyncErrorCatch() {
  console.log('\n=== 实验 B：外层 try/catch 捕获内层异步错误 ===');
  const app = new MiniKoa();

  // 不像 Express 非得写 4 个参数，Koa 只要普通 try/catch 包住 await next() 就行
  app.use(async (ctx, next) => {
    try {
      ctx.logs.push('M1 进（开启 try）');
      await next();
    } catch (err) {
      ctx.status = 500;
      ctx.body = { ok: false, error: err.message };
      ctx.logs.push(`M1 catch（成功兜住内层异步错误: ${err.message}）`);
    }
  });

  app.use(async (ctx, next) => {
    ctx.logs.push('M2 进');
    await next();
    // 因为内层抛了错，这一行不会执行！控制权直接飞回 M1 的 catch
    ctx.logs.push('M2 出（不会执行到这里）');
  });

  app.use(async (ctx) => {
    ctx.logs.push('M3 芯（等待 20ms 后抛出异步错误）');
    await sleep(20);
    throw new Error('库存扣减失败');
  });

  const ctx = await app.handle();
  console.log('执行轨迹:\n  ' + ctx.logs.join('\n  '));
  console.log('最终响应:', ctx.status, JSON.stringify(ctx.body));
}

async function demo3ForgotAwaitPitfall() {
  console.log('\n=== 实验 C：踩坑——忘记 await next() 会怎样？ ===');
  const app = new MiniKoa();

  app.use(async (ctx, next) => {
    ctx.logs.push('M1 进');
    // 故意漏掉 await！next() 返回的 Promise 没人等它
    next();
    ctx.logs.push('M1 出（糟糕！内层还没跑完我就提前结束了！）');
  });

  app.use(async (ctx) => {
    ctx.logs.push('M2 开始 40ms 异步任务');
    await sleep(40);
    ctx.body = '迟到的结果';
    ctx.logs.push('M2 终于完成（但 M1 早就退出了）');
  });

  const ctx = await app.handle();
  console.log('handle() 返回时的 logs:\n  ' + ctx.logs.join('\n  '));
  console.log('handle() 返回时的 body:', ctx.body);
  // 等待孤立的异步任务自己跑完，避免它干扰下一个实验的输出
  await sleep(60);
  console.log('60ms 后的 logs:\n  ' + ctx.logs.join('\n  '));
}

async function demo4DuplicateNextPitfall() {
  console.log('\n=== 实验 D：踩坑——同一个中间件调用两次 next() ===');
  const app = new MiniKoa();

  app.use(async (ctx, next) => {
    await next();
    // 比如写 if (flag) await next(); 但忘了 return，不小心又调了一次！
    await next();
  });

  app.use(async (ctx) => {
    ctx.body = 'hi';
  });

  try {
    await app.handle();
  } catch (err) {
    console.log('触发 compose 防护机制:', err.message);
  }
}

async function main() {
  await demo1NormalOnion();
  await demo2AsyncErrorCatch();
  await demo3ForgotAwaitPitfall();
  await demo4DuplicateNextPitfall();
  console.log('\n=== 全部 Koa 洋葱模型实验结束 ===');
}

main().catch((err) => {
  console.error('实验运行失败:', err);
  process.exit(1);
});
